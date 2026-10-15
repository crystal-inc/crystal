//! The capture bridge: the web-capture bundle as a user script in one isolated
//! content world, and a reply-capable message handler reachable ONLY from that
//! world. Page scripts share the DOM with the bundle but never its globals, and
//! `window.webkit.messageHandlers` in the page world stays empty.
use super::asset_fetch::{self, AssetPolicy, FetchKind};
use super::PickerAction;
use base64::Engine;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, ProtocolObject},
    DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{
    NSArray, NSDictionary, NSError, NSHTTPCookie, NSNull, NSNumber, NSObjectProtocol, NSString,
};
use objc2_web_kit::{
    WKContentWorld, WKHTTPCookieStore, WKScriptMessage, WKScriptMessageHandlerWithReply,
    WKUserContentController, WKUserScript, WKUserScriptInjectionTime,
};
use std::{cell::RefCell, ptr::NonNull, rc::Rc};

const BUNDLE: &str = include_str!("webCapture.js");
/// The message-handler name the bundle posts to (`protocol.ts`).
const HANDLER: &str = "crystalCapture";
const WORLD: &str = "crystal-capture";

/// A message body nests at most this deep, holds at most this many values, and
/// no string longer than this many bytes. Anything larger is not a bridge
/// message and is refused before it is copied.
const MAX_DEPTH: usize = 8;
const MAX_VALUES: usize = 4096;
const MAX_STRING_BYTES: usize = 64 * 1024;

/// Resolves the page's `postMessage` promise: `(value, error message)`.
pub(super) type Reply = block2::DynBlock<dyn Fn(*mut AnyObject, *mut NSString)>;
type Receiver = Rc<dyn Fn(&WKScriptMessage, &Reply)>;

pub(super) struct HandlerState {
    receiver: RefCell<Option<Receiver>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "CrystalCaptureHandler"]
    #[thread_kind = MainThreadOnly]
    #[ivars = HandlerState]
    pub(super) struct CaptureHandler;

    unsafe impl NSObjectProtocol for CaptureHandler {}

    unsafe impl WKScriptMessageHandlerWithReply for CaptureHandler {
        #[unsafe(method(userContentController:didReceiveScriptMessage:replyHandler:))]
        fn did_receive(
            &self,
            _controller: &WKUserContentController,
            message: &WKScriptMessage,
            reply: &Reply,
        ) {
            // The bundle runs in the main frame only; a subframe has no business here.
            let main_frame = unsafe { message.frameInfo().isMainFrame() };
            let receiver = self.ivars().receiver.borrow().clone();
            match receiver {
                Some(receiver) if main_frame => receiver(message, reply),
                _ => reply_null(reply),
            }
        }
    }
);

impl CaptureHandler {
    /// Answers every message with null until a receiver is attached: the
    /// handler must exist before the web view does, its receiver after.
    pub(super) fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let handler = mtm.alloc::<Self>().set_ivars(HandlerState {
            receiver: RefCell::new(None),
        });
        unsafe { msg_send![super(handler), init] }
    }
    pub(super) fn attach(&self, receiver: impl Fn(&WKScriptMessage, &Reply) + 'static) {
        *self.ivars().receiver.borrow_mut() = Some(Rc::new(receiver));
    }
    /// Later messages are answered with null and reach nobody.
    pub(super) fn detach(&self) {
        self.ivars().receiver.borrow_mut().take();
    }
}

pub(super) fn reply_null(reply: &Reply) {
    reply.call((std::ptr::null_mut(), std::ptr::null_mut()));
}

/// A reply kept past the message callback, for a request answered later.
/// Answered at most once; dropping it unanswered answers null, so the page's
/// promise always settles.
pub(super) struct PendingReply(Option<block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSString)>>);
impl PendingReply {
    pub(super) fn new(reply: &Reply) -> Self {
        Self(Some(reply.copy()))
    }
    pub(super) fn answer(mut self, value: Option<&str>) {
        let Some(reply) = self.0.take() else { return };
        match value {
            Some(value) => {
                let value = NSString::from_str(value);
                reply.call((
                    Retained::as_ptr(&value) as *mut AnyObject,
                    std::ptr::null_mut(),
                ));
            }
            None => reply.call((std::ptr::null_mut(), std::ptr::null_mut())),
        }
    }
}
impl Drop for PendingReply {
    fn drop(&mut self) {
        if let Some(reply) = self.0.take() {
            reply.call((std::ptr::null_mut(), std::ptr::null_mut()));
        }
    }
}

/// The picker pill's request (`{ type: 'action', action }` in `protocol.ts`),
/// accepted only in exactly that shape. Clearing never crosses: the bundle
/// reports it as an ordinary `selection: null`.
pub(super) fn picker_action(body: &serde_json::Value) -> Option<PickerAction> {
    let body = body.as_object()?;
    if body.len() != 2 || body.get("type")?.as_str()? != "action" {
        return None;
    }
    match body.get("action")?.as_str()? {
        "insert" => Some(PickerAction::Insert),
        "copy" => Some(PickerAction::Copy),
        _ => None,
    }
}

/// A pill action native acts on: none while the editor reports the picker
/// busy, so a press that slips through cannot clear the pasteboard and then
/// be dropped by the editor.
pub(super) fn admitted_picker_action(
    body: &serde_json::Value,
    picker_busy: bool,
) -> Option<PickerAction> {
    if picker_busy {
        return None;
    }
    picker_action(body)
}

/// What a capture covers, as the bundle names it (`CaptureTarget`).
pub(super) fn capture_target(target: &str) -> Result<&'static str, String> {
    match target {
        "page" => Ok("page"),
        "selection" => Ok("selection"),
        _ => Err("invalid-target".into()),
    }
}

/// The function body run in the capture world; `target` arrives as an argument,
/// never spliced into source.
pub(super) const CAPTURE_SCRIPT: &str =
    "return await globalThis.__crystalWebCapture.capture(target)";

pub(super) fn capture_arguments(target: &str) -> Retained<NSDictionary<NSString, AnyObject>> {
    let value = NSString::from_str(target);
    let value: &AnyObject = &value;
    NSDictionary::from_slices(&[&*NSString::from_str("target")], &[value])
}

/// The bundle's `CaptureResponse` JSON, verbatim, from a script completion.
/// The length is checked before the string is copied out of WebKit.
pub(super) fn capture_json(value: *mut AnyObject, error: *mut NSError) -> Result<String, String> {
    if !error.is_null() {
        return Err("capture-failed".into());
    }
    let text = unsafe { value.as_ref() }
        .and_then(|value| value.downcast_ref::<NSString>())
        .ok_or("capture-failed")?;
    if !within_capture_limits(text.len()) {
        return Err("capture-too-large".into());
    }
    Ok(text.to_string())
}

/// A web view snapshot as a PNG `data:` URL.
pub(super) fn png_data_url(image: &NSImage) -> Option<String> {
    let tiff = image.TIFFRepresentation()?;
    let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)?;
    let png = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png.to_vec())
    ))
}

pub(super) fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    unsafe { WKContentWorld::worldWithName(&NSString::from_str(WORLD), mtm) }
}

/// Install the bundle and the handler on a configuration's controller, before
/// the web view is created. WebKit injects the script once per main-frame
/// document, which the bundle requires: it is not idempotent within a world.
pub(super) fn install(
    mtm: MainThreadMarker,
    controller: &WKUserContentController,
    handler: &CaptureHandler,
) {
    let world = world(mtm);
    unsafe {
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
            mtm.alloc(),
            &NSString::from_str(BUNDLE),
            WKUserScriptInjectionTime::AtDocumentEnd,
            true,
            &world,
        );
        controller.addUserScript(&script);
        controller.addScriptMessageHandlerWithReply_contentWorld_name(
            ProtocolObject::from_ref(handler),
            &world,
            &NSString::from_str(HANDLER),
        );
    }
}

/// The controller retains its handler; removing it breaks that ownership.
pub(super) fn uninstall(mtm: MainThreadMarker, controller: &WKUserContentController) {
    unsafe {
        controller.removeScriptMessageHandlerForName_contentWorld(
            &NSString::from_str(HANDLER),
            &world(mtm),
        );
    }
}

/// A capture's JSON reply larger than this is refused rather than handed to
/// the trusted document.
pub(super) const MAX_CAPTURE_BYTES: usize = 32 * 1024 * 1024;
pub(super) fn within_capture_limits(len: usize) -> bool {
    len <= MAX_CAPTURE_BYTES
}

/// A cookie's SameSite attribute, as the guest profile stores it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SameSite {
    None,
    Lax,
    Strict,
}
/// `NSHTTPCookie.sameSitePolicy`: `lax`, `strict`, or nil. An unset (or
/// unrecognised) policy is treated as Lax, WebKit's default.
pub(super) fn same_site_policy(policy: Option<&str>) -> SameSite {
    match policy.map(str::to_ascii_lowercase).as_deref() {
        Some("strict") => SameSite::Strict,
        Some("none") => SameSite::None,
        _ => SameSite::Lax,
    }
}
/// One cookie of the guest profile, in the store's order.
pub(super) struct StoredCookie {
    pub(super) domain: String,
    pub(super) path: String,
    pub(super) name: String,
    pub(super) value: String,
    pub(super) secure: bool,
    pub(super) same_site: SameSite,
}

/// The `Cookie` header the guest profile would send to `url` for an image the
/// page at `page_origin` asked for: domain match (host-only cookies exact,
/// `.domain` cookies also on subdomains), RFC 6265 path match on segment
/// boundaries, secure cookies over https only, and Lax/Strict cookies only
/// when the asset is on the page's own origin. Origin equality stands in for
/// "same site" deliberately: without a public-suffix list it can only ever
/// send fewer cookies than the browser would, never more.
pub(super) fn cookie_header(
    cookies: &[StoredCookie],
    url: &tauri::Url,
    page_origin: &url::Origin,
) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    let secure = url.scheme() == "https";
    let same_origin = url.origin() == *page_origin;
    let path = url.path();
    let pairs: Vec<String> = cookies
        .iter()
        .filter(|cookie| {
            let domain = cookie.domain.to_ascii_lowercase();
            let bare = domain.trim_start_matches('.');
            let domain_ok = host == bare
                || (domain.starts_with('.')
                    && host
                        .strip_suffix(bare)
                        .is_some_and(|rest| rest.ends_with('.')));
            let cookie_path = cookie.path.as_str();
            let path_ok = path == cookie_path
                || (path.starts_with(cookie_path)
                    && (cookie_path.ends_with('/') || path[cookie_path.len()..].starts_with('/')));
            let same_site_ok = same_origin || cookie.same_site == SameSite::None;
            domain_ok && path_ok && (!cookie.secure || secure) && same_site_ok
        })
        .map(|cookie| format!("{}={}", cookie.name, cookie.value))
        .collect();
    (!pairs.is_empty()).then(|| pairs.join("; "))
}

/// One native asset fetch made on behalf of a page in a guest profile.
pub(super) struct ProfileFetch {
    pub(super) url: tauri::Url,
    pub(super) kind: FetchKind,
    /// The page that asked; Lax/Strict cookies go only to assets on this origin.
    pub(super) page_origin: url::Origin,
    /// The guest's own `navigator.userAgent`, so servers answer as they do the page.
    pub(super) user_agent: Option<String>,
    pub(super) policy: AssetPolicy,
}

/// Fetches `request` with the cookies `store` would send for it (`cookie_header`)
/// and calls `done` exactly once, on the main thread, with the asset's `data:`
/// URL or `None`. `asset_fetch` owns which addresses are reachable; a refused
/// target answers at once, before the cookie store is read.
pub(super) fn fetch_with_profile_cookies(
    store: &WKHTTPCookieStore,
    request: ProfileFetch,
    done: impl FnOnce(Option<String>) + 'static,
) {
    if !asset_fetch::target_allowed(&request.url, &request.policy) {
        return done(None);
    }
    let pending = RefCell::new(Some((request, done)));
    let with_cookies = block2::RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
        let Some((request, done)) = pending.borrow_mut().take() else {
            return;
        };
        let jar: Vec<_> = unsafe { cookies.as_ref() }
            .iter()
            .map(|cookie| StoredCookie {
                domain: cookie.domain().to_string(),
                path: cookie.path().to_string(),
                name: cookie.name().to_string(),
                value: cookie.value().to_string(),
                secure: cookie.isSecure(),
                same_site: same_site_policy(
                    cookie
                        .sameSitePolicy()
                        .map(|policy| policy.to_string())
                        .as_deref(),
                ),
            })
            .collect();
        let cookie = cookie_header(&jar, &request.url, &request.page_origin);
        let mtm = MainThreadMarker::new().expect("cookie store completes on the main thread");
        // `done` is main-thread-only; it travels through the fetch bound to it.
        let done = dispatch2::MainThreadBound::new(done, mtm);
        let ProfileFetch {
            url,
            kind,
            user_agent,
            policy,
            ..
        } = request;
        tauri::async_runtime::spawn(async move {
            let asset = asset_fetch::fetch(url, kind, cookie, user_agent, policy).await;
            dispatch2::DispatchQueue::main().exec_async(move || {
                let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
                (done.into_inner(mtm))(asset);
            });
        });
    });
    unsafe { store.getAllCookies(&with_cookies) };
}

/// Copies a script message body (the Foundation image of a JS value) into JSON,
/// or `None` when it holds anything a bridge message cannot: another object
/// type, non-string keys, or more than the bounds above.
pub(super) fn body_to_json(body: &AnyObject) -> Option<serde_json::Value> {
    let mut budget = MAX_VALUES;
    to_json(body, 0, &mut budget)
}

fn to_json(value: &AnyObject, depth: usize, budget: &mut usize) -> Option<serde_json::Value> {
    use serde_json::Value;
    if depth > MAX_DEPTH {
        return None;
    }
    *budget = budget.checked_sub(1)?;
    if let Some(text) = value.downcast_ref::<NSString>() {
        let text = text.to_string();
        return (text.len() <= MAX_STRING_BYTES).then_some(Value::String(text));
    }
    if let Some(number) = value.downcast_ref::<NSNumber>() {
        // A JS boolean arrives as the CFBoolean singleton class, not a plain number.
        if number.class() == NSNumber::new_bool(true).class() {
            return Some(Value::Bool(number.as_bool()));
        }
        let float = number.as_f64();
        return if float.fract() == 0. && float.abs() < 9_007_199_254_740_992. {
            Some(Value::from(float as i64))
        } else {
            serde_json::Number::from_f64(float).map(Value::Number)
        };
    }
    if value.downcast_ref::<NSNull>().is_some() {
        return Some(Value::Null);
    }
    if let Some(array) = value.downcast_ref::<NSArray>() {
        return array
            .iter()
            .map(|item| to_json(&item, depth + 1, budget))
            .collect::<Option<Vec<_>>>()
            .map(Value::Array);
    }
    if let Some(dictionary) = value.downcast_ref::<NSDictionary>() {
        let mut object = serde_json::Map::new();
        for key in dictionary.keys() {
            let item = dictionary.objectForKey(&key)?;
            let key = key.downcast_ref::<NSString>()?.to_string();
            object.insert(key, to_json(&item, depth + 1, budget)?);
        }
        return Some(Value::Object(object));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::super::BrowserEvent;
    use super::*;
    fn cookie(domain: &str, path: &str, name: &str, value: &str, secure: bool) -> StoredCookie {
        StoredCookie {
            domain: domain.into(),
            path: path.into(),
            name: name.into(),
            value: value.into(),
            secure,
            same_site: SameSite::None,
        }
    }
    fn same_site(name: &str, same_site: SameSite) -> StoredCookie {
        StoredCookie {
            same_site,
            ..cookie(".example.com", "/", name, "1", false)
        }
    }
    fn url(value: &str) -> tauri::Url {
        tauri::Url::parse(value).unwrap()
    }
    /// A page on another origin: SameSite=None cookies only.
    fn elsewhere() -> url::Origin {
        url("https://page.test/").origin()
    }
    #[test]
    fn cookie_header_matches_domain_path_and_secure() {
        let jar = vec![
            cookie(".example.com", "/", "a", "1", false),
            cookie("example.com", "/app", "b", "2", false),
            cookie("other.com", "/", "x", "9", false),
            cookie(".example.com", "/", "s", "3", true),
        ];
        let http = url("http://img.example.com/app/logo.png");
        assert_eq!(
            cookie_header(&jar, &http, &elsewhere()).as_deref(),
            Some("a=1")
        );
        let https = url("https://example.com/app/x.png");
        assert_eq!(
            cookie_header(&jar, &https, &elsewhere()).as_deref(),
            Some("a=1; b=2; s=3")
        );
    }
    #[test]
    fn cookie_paths_match_on_segment_boundaries() {
        let jar = vec![
            cookie("example.com", "/app", "b", "2", false),
            cookie("example.com", "/app/", "d", "4", false),
        ];
        let sibling = url("http://example.com/application/x.png");
        assert_eq!(cookie_header(&jar, &sibling, &elsewhere()), None);
        let exact = url("http://example.com/app");
        assert_eq!(
            cookie_header(&jar, &exact, &elsewhere()).as_deref(),
            Some("b=2")
        );
    }
    #[test]
    fn host_only_cookies_skip_subdomains_and_lookalikes() {
        let jar = vec![
            cookie("example.com", "/", "h", "1", false),
            cookie(".example.com", "/", "d", "2", false),
        ];
        let sub = url("http://img.example.com/x.png");
        assert_eq!(
            cookie_header(&jar, &sub, &elsewhere()).as_deref(),
            Some("d=2")
        );
        let lookalike = url("http://badexample.com/x.png");
        assert_eq!(cookie_header(&jar, &lookalike, &elsewhere()), None);
    }
    #[test]
    fn same_site_cookies_go_only_to_the_page_origin() {
        let jar = vec![
            same_site("lax", SameSite::Lax),
            same_site("strict", SameSite::Strict),
            same_site("none", SameSite::None),
        ];
        let asset = url("https://cdn.example.com/a.png");
        // Same origin as the page: every cookie the browser itself would send.
        assert_eq!(
            cookie_header(&jar, &asset, &url("https://cdn.example.com/page").origin()).as_deref(),
            Some("lax=1; strict=1; none=1")
        );
        // Another origin, even on the same site or another port: SameSite=None only.
        for page in [
            "https://www.example.com/",
            "https://cdn.example.com:8443/",
            "http://cdn.example.com/",
        ] {
            assert_eq!(
                cookie_header(&jar, &asset, &url(page).origin()).as_deref(),
                Some("none=1"),
                "{page}"
            );
        }
        // An opaque page origin (a frame preview) matches no asset origin.
        assert_eq!(
            cookie_header(&jar, &asset, &url("about:blank").origin()).as_deref(),
            Some("none=1")
        );
    }
    #[test]
    fn an_unset_same_site_policy_is_lax() {
        assert_eq!(same_site_policy(None), SameSite::Lax);
        assert_eq!(same_site_policy(Some("lax")), SameSite::Lax);
        assert_eq!(same_site_policy(Some("Strict")), SameSite::Strict);
        assert_eq!(same_site_policy(Some("none")), SameSite::None);
        assert_eq!(same_site_policy(Some("bogus")), SameSite::Lax);
    }
    #[test]
    fn picker_actions_are_insert_or_copy_and_nothing_else() {
        use serde_json::json;
        assert_eq!(
            picker_action(&json!({"type": "action", "action": "insert"})),
            Some(PickerAction::Insert)
        );
        assert_eq!(
            picker_action(&json!({"type": "action", "action": "copy"})),
            Some(PickerAction::Copy)
        );
        for body in [
            json!({"type": "action", "action": "clear"}),
            json!({"type": "action", "action": "Insert"}),
            json!({"type": "action", "action": 1}),
            json!({"type": "action"}),
            json!({"type": "action", "action": "copy", "extra": true}),
            json!({"type": "selection", "action": "copy"}),
            json!(["action", "copy"]),
            json!(null),
        ] {
            assert_eq!(picker_action(&body), None, "{body}");
        }
    }
    #[test]
    fn no_picker_action_is_admitted_while_the_picker_is_busy() {
        let copy = serde_json::json!({"type": "action", "action": "copy"});
        assert_eq!(admitted_picker_action(&copy, true), None);
        assert_eq!(
            admitted_picker_action(&copy, false),
            Some(PickerAction::Copy)
        );
    }
    #[test]
    fn an_action_event_crosses_as_kebab_tagged_json() {
        let event = BrowserEvent::Action {
            document_id: 7,
            action: PickerAction::Copy,
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({"type": "action", "documentId": 7, "action": "copy"})
        );
    }
    #[test]
    fn capture_size_cap_is_32_mib() {
        assert!(within_capture_limits(32 * 1024 * 1024));
        assert!(!within_capture_limits(32 * 1024 * 1024 + 1));
    }
}
