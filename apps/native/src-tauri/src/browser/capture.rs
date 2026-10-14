//! The capture bridge: the web-capture bundle as a user script in one isolated
//! content world, and a reply-capable message handler reachable ONLY from that
//! world. Page scripts share the DOM with the bundle but never its globals, and
//! `window.webkit.messageHandlers` in the page world stays empty.
use base64::Engine;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, ProtocolObject},
    DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{
    NSArray, NSDictionary, NSError, NSNull, NSNumber, NSObjectProtocol, NSString,
};
use objc2_web_kit::{
    WKContentWorld, WKScriptMessage, WKScriptMessageHandlerWithReply, WKUserContentController,
    WKUserScript, WKUserScriptInjectionTime,
};
use std::{cell::RefCell, rc::Rc};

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

/// The `Cookie` header the guest profile would send to `url`: domain match
/// (host-only cookies exact, `.domain` cookies also on subdomains), RFC 6265
/// path match on segment boundaries, and secure cookies over https only. A
/// cookie is `(domain, path, name, value, secure)`, in the store's order.
pub(super) fn cookie_header(
    cookies: &[(String, String, String, String, bool)],
    url: &tauri::Url,
) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    let secure = url.scheme() == "https";
    let path = url.path();
    let pairs: Vec<String> = cookies
        .iter()
        .filter(|(domain, cookie_path, _, _, only_secure)| {
            let domain = domain.to_ascii_lowercase();
            let bare = domain.trim_start_matches('.');
            let domain_ok = host == bare
                || (domain.starts_with('.')
                    && host
                        .strip_suffix(bare)
                        .is_some_and(|rest| rest.ends_with('.')));
            let path_ok = path == cookie_path
                || (path.starts_with(cookie_path.as_str())
                    && (cookie_path.ends_with('/') || path[cookie_path.len()..].starts_with('/')));
            domain_ok && path_ok && (!*only_secure || secure)
        })
        .map(|(_, _, name, value, _)| format!("{name}={value}"))
        .collect();
    (!pairs.is_empty()).then(|| pairs.join("; "))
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
    use super::*;
    fn c(d: &str, p: &str, n: &str, v: &str, s: bool) -> (String, String, String, String, bool) {
        (d.into(), p.into(), n.into(), v.into(), s)
    }
    #[test]
    fn cookie_header_matches_domain_path_and_secure() {
        let jar = vec![
            c(".example.com", "/", "a", "1", false),
            c("example.com", "/app", "b", "2", false),
            c("other.com", "/", "x", "9", false),
            c(".example.com", "/", "s", "3", true),
        ];
        let http = tauri::Url::parse("http://img.example.com/app/logo.png").unwrap();
        assert_eq!(cookie_header(&jar, &http).as_deref(), Some("a=1"));
        let https = tauri::Url::parse("https://example.com/app/x.png").unwrap();
        assert_eq!(
            cookie_header(&jar, &https).as_deref(),
            Some("a=1; b=2; s=3")
        );
    }
    #[test]
    fn cookie_paths_match_on_segment_boundaries() {
        let jar = vec![
            c("example.com", "/app", "b", "2", false),
            c("example.com", "/app/", "d", "4", false),
        ];
        let sibling = tauri::Url::parse("http://example.com/application/x.png").unwrap();
        assert_eq!(cookie_header(&jar, &sibling), None);
        let exact = tauri::Url::parse("http://example.com/app").unwrap();
        assert_eq!(cookie_header(&jar, &exact).as_deref(), Some("b=2"));
    }
    #[test]
    fn host_only_cookies_skip_subdomains_and_lookalikes() {
        let jar = vec![
            c("example.com", "/", "h", "1", false),
            c(".example.com", "/", "d", "2", false),
        ];
        let sub = tauri::Url::parse("http://img.example.com/x.png").unwrap();
        assert_eq!(cookie_header(&jar, &sub).as_deref(), Some("d=2"));
        let lookalike = tauri::Url::parse("http://badexample.com/x.png").unwrap();
        assert_eq!(cookie_header(&jar, &lookalike), None);
    }
    #[test]
    fn capture_size_cap_is_32_mib() {
        assert!(within_capture_limits(32 * 1024 * 1024));
        assert!(!within_capture_limits(32 * 1024 * 1024 + 1));
    }
}
