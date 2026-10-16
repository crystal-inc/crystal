//! Hidden capture sessions: an off-screen `WKWebView` on the visible browser's
//! profile, which the shared `capturePage` pipeline drives one call at a time —
//! the same way the server drives Playwright. A session loads one URL fresh,
//! runs closures the trusted document sends in the isolated `crystal-capture`
//! content world (page CSP does not govern it, and page scripts never see its
//! globals), snapshots document regions and fetches assets with the profile's
//! cookies. The only thing injected ahead of time is [`HIDE_SCROLLBARS`], a
//! style with no script behind it, and no message handler is registered. A
//! session is never shown, holds one of [`MAX_SESSIONS`] slots, and closes
//! itself after [`SessionConfig::idle`] without a call.
use super::asset_fetch::{AssetClient, AssetPolicy, FetchKind};
use super::capture::{self, ProfileFetch};
use super::macos;
use super::DocumentRect;
use objc2::{
    define_class, msg_send,
    rc::{Retained, Weak},
    runtime::{AnyObject, NSObject, ProtocolObject},
    sel, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message,
};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{
    NSDictionary, NSError, NSHTTPURLResponse, NSObjectProtocol, NSString, NSURLRequest, NSURL,
    NSUUID,
};
use objc2_web_kit::{
    WKAudiovisualMediaTypes, WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction,
    WKNavigationActionPolicy, WKNavigationDelegate, WKNavigationResponse,
    WKNavigationResponsePolicy, WKOpenPanelParameters, WKPermissionDecision, WKSecurityOrigin,
    WKSnapshotConfiguration, WKUIDelegate, WKUserScript, WKUserScriptInjectionTime, WKWebView,
    WKWebViewConfiguration, WKWindowFeatures,
};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    time::Duration,
};

/// Sessions that may be open at once; one more `open` answers `capture-session-limit`.
pub(super) const MAX_SESSIONS: usize = 2;
/// The largest viewport edge a session accepts, in CSS px. The capture's own
/// pixel budget (`capture-limits.ts`) is far tighter; this only keeps a
/// malformed request from allocating an absurd surface.
const MAX_VIEWPORT_EDGE: u32 = 16_384;
/// The largest device pixel ratio a session accepts.
const MAX_PIXEL_RATIO: f64 = 4.;
/// The longest a single `evaluate` may be given. The capture's own deadline
/// (`maxCaptureMs`, 30 s by default) is the one that normally decides.
const MAX_EVALUATE_MS: u32 = 120_000;
/// Half a point absorbs the page's fractional layout when a snapshot rect is
/// checked against the viewport (as in the visible guest's snapshot).
const SNAPSHOT_SLACK: f64 = 0.5;

/// Injected at document start, in the capture world, into every session page
/// (and only there: each session has its own content controller). A classic
/// scrollbar — System Settings' "Always", or a mouse attached — would take
/// ~15 px of the layout, so the page would lay out narrower than the viewport
/// the server's headless Chromium captures at. Hidden, layout width is the
/// viewport width; the page can still be scrolled.
const HIDE_SCROLLBARS: &str = r#"(() => {
  const style = document.createElement('style');
  style.textContent = 'html{scrollbar-width:none!important}::-webkit-scrollbar{width:0!important;height:0!important;display:none!important}';
  (document.head || document.documentElement).append(style);
})();"#;

/// Answers one session call, exactly once, on the main thread.
pub(super) type Done = Box<dyn FnOnce(Result<String, String>)>;

/// How a session behaves. The application always uses the default; only the
/// native probe passes another, through the crate-private [`open`]. Nothing the
/// trusted document or a page can reach changes it.
#[derive(Clone)]
pub(super) struct SessionConfig {
    /// Where the session's native asset fetches may go (`asset_fetch.rs`).
    pub(super) assets: AssetPolicy,
    /// A session that receives no call for this long closes itself. Time spent
    /// inside a call does not count: the clock restarts when the call answers.
    pub(super) idle: Duration,
    /// An `open` whose page has not finished loading by then answers
    /// `navigation-failed:timeout` and the session closes.
    pub(super) load_timeout: Duration,
    /// A `snapshot` or `fetch` that has not answered by then answers `""`
    /// (unavailable): no WebKit or network callback can hold a call — and so
    /// the session's slot, which idle never reclaims mid-call — forever.
    pub(super) call_timeout: Duration,
}
impl Default for SessionConfig {
    fn default() -> Self {
        Self {
            assets: AssetPolicy::default(),
            idle: Duration::from_secs(60),
            load_timeout: Duration::from_secs(30),
            call_timeout: Duration::from_secs(15),
        }
    }
}

/// What one session opens: a URL at a viewport.
pub(super) struct OpenRequest {
    pub(super) url: String,
    pub(super) width: u32,
    pub(super) height: u32,
    pub(super) pixel_ratio: f64,
}

thread_local! {
    static CAPTURE_SESSIONS: RefCell<HashMap<String, CaptureSession>> = RefCell::new(HashMap::new());
}

struct SessionState {
    id: String,
    config: SessionConfig,
    denied_origins: Vec<url::Origin>,
    /// Non-owning; cleared before the owning session releases the view.
    view: Cell<*const WKWebView>,
    closed: Cell<bool>,
    /// The `open` call, until the first page finishes loading or fails.
    opening: RefCell<Option<Done>>,
    /// Calls in flight, by token. Each is answered once: by its completion,
    /// its timeout, or the session closing — whichever comes first.
    pending: RefCell<HashMap<u64, Done>>,
    next_token: Cell<u64>,
    /// Bumped by every call and every answer; the idle timer of an older
    /// generation does nothing.
    activity: Cell<u64>,
    /// The page's own `navigator.userAgent`, sent with native fetches so
    /// servers answer as they do the page.
    user_agent: RefCell<Option<String>>,
    /// Built once at open and shared by every native fetch of the session.
    assets: AssetClient,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "CrystalCaptureSessionDelegate"]
    #[thread_kind = MainThreadOnly]
    #[ivars = SessionState]
    struct SessionDelegate;
    unsafe impl NSObjectProtocol for SessionDelegate {}
    unsafe impl WKNavigationDelegate for SessionDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn navigation(
            &self,
            _view: &WKWebView,
            action: &WKNavigationAction,
            callback: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let policy = unsafe {
                let requested = action
                    .request()
                    .URL()
                    .and_then(|url| url.absoluteString())
                    .map(|url| url.to_string());
                let subframe = action
                    .targetFrame()
                    .is_some_and(|frame| !frame.isMainFrame());
                let allowed = requested.as_deref().is_some_and(|url| {
                    macos::allowed_url(url, &self.ivars().denied_origins)
                        || (subframe && matches!(url, "about:blank" | "about:srcdoc"))
                });
                if allowed && !action.shouldPerformDownload() {
                    WKNavigationActionPolicy::Allow
                } else {
                    WKNavigationActionPolicy::Cancel
                }
            };
            callback.call((policy,));
        }
        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response(
            &self,
            _view: &WKWebView,
            response: &WKNavigationResponse,
            callback: &block2::Block<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let failure = unsafe {
                if !response.isForMainFrame() {
                    None
                } else if !response.canShowMIMEType() {
                    Some("navigation-failed:unsupported".to_string())
                } else {
                    response
                        .response()
                        .downcast::<NSHTTPURLResponse>()
                        .ok()
                        .and_then(|response| status_failure(response.statusCode()))
                }
            };
            let policy = match failure {
                Some(error) => {
                    self.fail_open(error);
                    WKNavigationResponsePolicy::Cancel
                }
                None => WKNavigationResponsePolicy::Allow,
            };
            callback.call((policy,));
        }
        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, view: &WKWebView, _navigation: Option<&WKNavigation>) {
            self.loaded(view);
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_provisional(
            &self,
            _view: &WKWebView,
            _navigation: Option<&WKNavigation>,
            error: &NSError,
        ) {
            self.load_failed(error);
        }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.load_failed(error);
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, _view: &WKWebView) {
            self.fail_open("navigation-failed:crashed".into());
        }
    }
    // A page nobody can see must not reach the user: every permission it asks
    // for is denied without a prompt, no file panel opens and no popup window
    // is created — the same answers the visible guest gives (`macos.rs`).
    unsafe impl WKUIDelegate for SessionDelegate {
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, _capture: WKMediaCaptureType, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) {
            callback.call((WKPermissionDecision::Deny,));
        }
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn upload(&self, _view: &WKWebView, _parameters: &WKOpenPanelParameters, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(*const objc2_foundation::NSArray<NSURL>)>) {
            callback.call((std::ptr::null(),));
        }
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn popup(&self, _view: &WKWebView, _configuration: &WKWebViewConfiguration, _action: &WKNavigationAction, _features: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
            None
        }
    }
    // Older supported WebKit exposes these permission hooks only as SPI; as in
    // the visible guest they only ever deny.
    impl SessionDelegate {
        #[unsafe(method(_webView:requestGeolocationPermissionForFrame:decisionHandler:))]
        fn geolocation_legacy(&self, _view: &WKWebView, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(objc2::runtime::Bool)>) {
            callback.call((objc2::runtime::Bool::NO,));
        }
        #[unsafe(method(_webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:))]
        fn geolocation(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) {
            callback.call((WKPermissionDecision::Deny,));
        }
        #[unsafe(method(webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:))]
        fn geolocation_public(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) {
            callback.call((WKPermissionDecision::Deny,));
        }
        #[unsafe(method(_webView:requestNotificationPermissionForSecurityOrigin:decisionHandler:))]
        fn notifications(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, callback: &block2::Block<dyn Fn(objc2::runtime::Bool)>) {
            callback.call((objc2::runtime::Bool::NO,));
        }
        #[unsafe(method(_webView:queryPermission:forOrigin:completionHandler:))]
        fn permission(&self, _view: &WKWebView, _name: &NSString, _origin: &WKSecurityOrigin, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) {
            callback.call((WKPermissionDecision::Deny,));
        }
        #[unsafe(method(_webView:requestDisplayCapturePermissionForOrigin:initiatedByFrame:withSystemAudio:decisionHandler:))]
        fn display_capture(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, _audio: bool, callback: &block2::Block<dyn Fn(isize)>) {
            callback.call((0,));
        }
    }
);

impl SessionDelegate {
    fn view(&self) -> Option<&WKWebView> {
        if self.ivars().closed.get() {
            None
        } else {
            unsafe { self.ivars().view.get().as_ref() }
        }
    }
    /// The first page finished: read its user agent, then answer `open` with the
    /// session id. Later loads (the page navigating itself) answer nothing.
    fn loaded(&self, view: &WKWebView) {
        if self.ivars().opening.borrow().is_none() {
            return;
        }
        let delegate = Weak::from_retained(&self.retain());
        let read = block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
            let Some(delegate) = delegate.load() else {
                return;
            };
            let agent = unsafe { value.as_ref() }
                .and_then(|value| value.downcast_ref::<NSString>())
                .map(|value| value.to_string());
            *delegate.ivars().user_agent.borrow_mut() = agent;
            let opening = delegate.ivars().opening.borrow_mut().take();
            if let Some(done) = opening {
                done(Ok(delegate.ivars().id.clone()));
                delegate.touch();
            }
        });
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str("navigator.userAgent"),
                None,
                &capture::world(self.mtm()),
                Some(&read),
            );
        }
    }
    fn load_failed(&self, error: &NSError) {
        // A replaced load (a redirect by script, a reload) is cancelled with
        // NSURLErrorCancelled and followed by the load that replaced it.
        if error.code() == -999 && error.domain().to_string() == "NSURLErrorDomain" {
            return;
        }
        self.fail_open("navigation-failed:network".into());
    }
    /// Answers a pending `open` with `error` and closes the session: it never
    /// handed out an id, so nobody else could.
    fn fail_open(&self, error: String) {
        let opening = self.ivars().opening.borrow_mut().take();
        if let Some(done) = opening {
            // The slot is free before anyone hears of the failure; the view is
            // torn down only after the WebKit callback this may run in returns.
            close_deferring_teardown(&self.ivars().id);
            done(Err(error));
        }
    }
    /// Registers one call in flight and returns its token.
    fn begin(&self, done: Done) -> u64 {
        let ivars = self.ivars();
        let token = ivars.next_token.get();
        ivars.next_token.set(token + 1);
        ivars.pending.borrow_mut().insert(token, done);
        self.touch();
        token
    }
    /// Answers one call, once; later answers for the same token are dropped.
    fn finish(&self, token: u64, result: Result<String, String>) {
        let done = self.ivars().pending.borrow_mut().remove(&token);
        if let Some(done) = done {
            done(result);
            self.touch();
        }
    }
    /// Restarts the idle clock. The timer only closes a session that has seen
    /// nothing since it was armed and has no call in flight.
    fn touch(&self) {
        let ivars = self.ivars();
        let generation = ivars.activity.get() + 1;
        ivars.activity.set(generation);
        let Ok(deadline) = dispatch2::DispatchTime::try_from(ivars.config.idle) else {
            return;
        };
        let delegate =
            dispatch2::MainThreadBound::new(Weak::from_retained(&self.retain()), self.mtm());
        let _ = dispatch2::DispatchQueue::main().after(deadline, move || {
            let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
            let Some(delegate) = delegate.into_inner(mtm).load() else {
                return;
            };
            let ivars = delegate.ivars();
            let idle = !ivars.closed.get()
                && ivars.activity.get() == generation
                && ivars.pending.borrow().is_empty()
                && ivars.opening.borrow().is_none();
            if idle {
                close(&ivars.id);
            }
        });
    }
    /// Puts back the root style a [`snapshot`] shifted, if any. Queued on the
    /// page before the call's answer reaches its caller, and WebKit runs one
    /// view's scripts in the order they were sent, so the caller's next call
    /// already sees the page restored.
    fn unshift(&self) {
        let Some(view) = self.view() else {
            return;
        };
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&format!("{RESTORE_SHIFT}(); undefined")),
                None,
                &capture::world(self.mtm()),
                None,
            );
        }
    }
    /// Arms a deadline that answers `token` with `answer` if nothing has by then.
    fn expire(&self, token: u64, after: Duration, answer: Result<String, String>) {
        let Ok(deadline) = dispatch2::DispatchTime::try_from(after) else {
            return self.finish(token, answer);
        };
        let delegate =
            dispatch2::MainThreadBound::new(Weak::from_retained(&self.retain()), self.mtm());
        let _ = dispatch2::DispatchQueue::main().after(deadline, move || {
            let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
            if let Some(delegate) = delegate.into_inner(mtm).load() {
                delegate.finish(token, answer);
            }
        });
    }
}

struct CaptureSession {
    window: Retained<NSWindow>,
    view: Retained<WKWebView>,
    delegate: Retained<SessionDelegate>,
}
impl Drop for CaptureSession {
    fn drop(&mut self) {
        let ivars = self.delegate.ivars();
        ivars.closed.set(true);
        ivars.view.set(std::ptr::null());
        let opening = ivars.opening.borrow_mut().take();
        let pending: Vec<Done> = ivars
            .pending
            .borrow_mut()
            .drain()
            .map(|(_, done)| done)
            .collect();
        for done in opening.into_iter().chain(pending) {
            done(Err("capture-session-closed".into()));
        }
        unsafe {
            self.view.setNavigationDelegate(None);
            self.view.setUIDelegate(None);
            self.view.stopLoading();
        }
        self.window.setContentView(None);
        self.window.orderOut(None);
        self.window.close();
    }
}

/// Whether `id` names an open capture session. Browser guests never do.
fn with_session<T>(
    id: &str,
    action: impl FnOnce(&CaptureSession) -> Result<T, String>,
) -> Result<T, String> {
    CAPTURE_SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let session = sessions.get(id).ok_or("capture-session-closed")?;
        action(session)
    })
}

/// Opens a session on the shared guest profile and loads `request.url` fresh.
/// An `Err` means nothing opened (`invalid-url`, `invalid-viewport`,
/// `capture-session-limit`, or `capture-session-unsupported` when this WebKit
/// cannot render an off-screen view). Otherwise `done` answers once: the
/// session id when the page has loaded, or `navigation-failed:<status>` — an
/// HTTP status of 400 or more, `network`, `unsupported` (a download), `crashed`
/// or `timeout` — in which case the session's slot is already free.
pub(super) fn open(
    identifier: &str,
    denied_origins: Vec<url::Origin>,
    config: SessionConfig,
    request: OpenRequest,
    done: Done,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Capture sessions require the main thread")?;
    if !macos::allowed_url(&request.url, &denied_origins) {
        return Err("invalid-url".into());
    }
    validate_viewport(request.width, request.height, request.pixel_ratio)?;
    if CAPTURE_SESSIONS.with(|sessions| sessions.borrow().len()) >= MAX_SESSIONS {
        return Err("capture-session-limit".into());
    }
    let support = webkit_support();
    if !support.occlusion_override {
        return Err("capture-session-unsupported".into());
    }
    if !support.scale_override {
        eprintln!(
            "[crystal-native] capture session: this WebKit cannot override the device scale; the page keeps the screen's devicePixelRatio instead of {}",
            request.pixel_ratio
        );
    }
    let url = NSURL::URLWithString(&NSString::from_str(&request.url)).ok_or("invalid-url")?;
    let assets = AssetClient::new(config.assets.clone()).map_err(|_| "asset-client-unavailable")?;
    let id = NSUUID::UUID().UUIDString().to_string();
    let frame = CGRect::new(
        CGPoint::new(0., 0.),
        CGSize::new(f64::from(request.width), f64::from(request.height)),
    );
    let window = offscreen_window(mtm, frame.size);
    let config_web = macos::guest_configuration(identifier, mtm);
    unsafe {
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
            mtm.alloc(),
            &NSString::from_str(HIDE_SCROLLBARS),
            WKUserScriptInjectionTime::AtDocumentStart,
            true,
            &capture::world(mtm),
        );
        config_web.userContentController().addUserScript(&script);
    }
    // Nothing plays sound or video from a page nobody can see.
    unsafe { config_web.setMediaTypesRequiringUserActionForPlayback(WKAudiovisualMediaTypes::All) };
    let view = unsafe { WKWebView::initWithFrame_configuration(mtm.alloc(), frame, &config_web) };
    unsafe { view.setPageZoom(1.) };
    override_device_scale(&view, request.pixel_ratio);
    clear_view_background(&view);
    window.setContentView(Some(&view));
    let load_timeout = config.load_timeout;
    let delegate = mtm.alloc::<SessionDelegate>().set_ivars(SessionState {
        id: id.clone(),
        config,
        denied_origins,
        view: Cell::new(Retained::as_ptr(&view)),
        closed: Cell::new(false),
        opening: RefCell::new(Some(done)),
        pending: RefCell::new(HashMap::new()),
        next_token: Cell::new(0),
        activity: Cell::new(0),
        user_agent: RefCell::new(None),
        assets,
    });
    let delegate: Retained<SessionDelegate> = unsafe { msg_send![super(delegate), init] };
    unsafe {
        view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        view.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    }
    present_offscreen(&window);
    if let Ok(deadline) = dispatch2::DispatchTime::try_from(load_timeout) {
        let loading = dispatch2::MainThreadBound::new(Weak::from_retained(&delegate), mtm);
        let _ = dispatch2::DispatchQueue::main().after(deadline, move || {
            let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
            if let Some(delegate) = loading.into_inner(mtm).load() {
                delegate.fail_open("navigation-failed:timeout".into());
            }
        });
    }
    unsafe { view.loadRequest(&NSURLRequest::requestWithURL(&url)) };
    CAPTURE_SESSIONS.with(|sessions| {
        sessions.borrow_mut().insert(
            id,
            CaptureSession {
                window,
                view,
                delegate,
            },
        );
    });
    Ok(())
}

/// Runs `source` — a function expression — on `arg_json`'s value in the
/// `crystal-capture` world of the session's page, awaits it and answers its
/// JSON. `done` answers once: the JSON (`null` for `undefined`),
/// `evaluate-failed:<message>`, `evaluate-timeout`, `capture-too-large`, or
/// `capture-session-closed`.
pub(super) fn evaluate(
    id: &str,
    source: &str,
    arg_json: String,
    timeout_ms: u32,
    done: Done,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Capture sessions require the main thread")?;
    let timeout = evaluate_timeout(timeout_ms)?;
    with_session(id, |session| {
        let delegate = &session.delegate;
        let token = delegate.begin(done);
        delegate.expire(token, timeout, Err("evaluate-timeout".into()));
        let weak = Weak::from_retained(delegate);
        let completed = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            if let Some(delegate) = weak.load() {
                delegate.finish(token, evaluate_result(value, error));
            }
        });
        let argument = NSString::from_str(&arg_json);
        let argument: &AnyObject = &argument;
        let arguments = NSDictionary::from_slices(&[&*NSString::from_str("argJson")], &[argument]);
        unsafe {
            session
                .view
                .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(&evaluate_body(source)),
                    Some(&arguments),
                    None,
                    &capture::world(mtm),
                    Some(&completed),
                );
        }
        Ok(())
    })
}

/// A PNG `data:` URL of `rect` (document CSS px), snapshotted from the
/// viewport WITHOUT scrolling the page. A rect already wholly in view is taken
/// where it is; any other is brought under the viewport by translating the root
/// element (`translate` on `<html>`, see [`shift_body`]) for the length of the
/// call, and the page's own style is put back before the call answers —
/// whatever answers it: the snapshot, its deadline, or the session closing.
/// `done` answers `""` when the rect cannot be shown whole in the viewport, the
/// snapshot fails or misses [`SessionConfig::call_timeout`], or
/// `capture-session-closed`.
///
/// Scrolling would change what is photographed and what the capture reads
/// next: the page's scroll listeners run (a scroll-driven product tour unmounts
/// its hero), its sticky elements move, and the scroll is left behind for the
/// rest of the pipeline. MEASURED with a Swift probe of this view: a
/// `WKSnapshotConfiguration.rect` outside the viewport answers blank pixels, so
/// an off-viewport rect has to be moved into view, and a transform moves the
/// content without the document scrolling.
pub(super) fn snapshot(id: &str, rect: DocumentRect, done: Done) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Capture sessions require the main thread")?;
    with_session(id, |session| {
        let delegate = &session.delegate;
        let restoring = Weak::from_retained(delegate);
        let done: Done = Box::new(move |result| {
            if let Some(delegate) = restoring.load() {
                delegate.unshift();
            }
            done(result);
        });
        let token = delegate.begin(done);
        if !rect.is_drawable() {
            delegate.finish(token, Ok(String::new()));
            return Ok(());
        }
        delegate.expire(
            token,
            delegate.ivars().config.call_timeout,
            Ok(String::new()),
        );
        let weak = Weak::from_retained(delegate);
        let shifted = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let Some(delegate) = weak.load() else {
                return;
            };
            let origin = evaluate_result(value, error)
                .ok()
                .and_then(|json| serde_json::from_str::<[f64; 2]>(&json).ok());
            let (Some([origin_x, origin_y]), Some(view)) = (origin, delegate.view()) else {
                return delegate.finish(token, Ok(String::new()));
            };
            let zoom = unsafe { view.pageZoom() };
            let bounds = view.bounds();
            let Some(visible) = viewport_rect(
                rect,
                (origin_x, origin_y),
                zoom,
                (bounds.size.width, bounds.size.height),
            ) else {
                return delegate.finish(token, Ok(String::new()));
            };
            take_snapshot(&delegate, view, visible, token);
        });
        unsafe {
            session
                .view
                .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(&shift_body(rect)),
                    None,
                    None,
                    &capture::world(mtm),
                    Some(&shifted),
                );
        }
        Ok(())
    })
}

fn take_snapshot(delegate: &SessionDelegate, view: &WKWebView, rect: CGRect, token: u64) {
    let config = unsafe { WKSnapshotConfiguration::new(delegate.mtm()) };
    unsafe {
        config.setRect(rect);
        // Wait for the shift above to reach the screen before reading it.
        config.setAfterScreenUpdates(true);
    }
    let weak = Weak::from_retained(&delegate.retain());
    let done = block2::RcBlock::new(
        move |image: *mut objc2_app_kit::NSImage, error: *mut NSError| {
            let Some(delegate) = weak.load() else {
                return;
            };
            let image = unsafe { image.as_ref() }.filter(|_| error.is_null());
            let url = image.and_then(capture::png_data_url).unwrap_or_default();
            delegate.finish(token, Ok(url));
        },
    );
    unsafe { view.takeSnapshotWithConfiguration_completionHandler(Some(&config), &done) };
}

/// Fetches `url` as `kind` natively, with the cookies the profile would send
/// for the session's current page. `done` answers the `data:` URL, `""` for
/// anything refused, failed or past [`SessionConfig::call_timeout`], or
/// `capture-session-closed`.
pub(super) fn fetch(id: &str, url: &str, kind: FetchKind, done: Done) -> Result<(), String> {
    with_session(id, |session| {
        let delegate = &session.delegate;
        let token = delegate.begin(done);
        let Ok(url) = tauri::Url::parse(url) else {
            delegate.finish(token, Ok(String::new()));
            return Ok(());
        };
        // Bounds the cookie-store read as well as the network fetch.
        delegate.expire(
            token,
            delegate.ivars().config.call_timeout,
            Ok(String::new()),
        );
        let page_origin = unsafe { session.view.URL() }
            .and_then(|url| url.absoluteString())
            .and_then(|url| url::Url::parse(&url.to_string()).ok())
            .map(|url| url.origin())
            .unwrap_or_else(url::Origin::new_opaque);
        let store = unsafe {
            session
                .view
                .configuration()
                .websiteDataStore()
                .httpCookieStore()
        };
        let request = ProfileFetch {
            url,
            kind,
            page_origin,
            user_agent: delegate.ivars().user_agent.borrow().clone(),
            client: delegate.ivars().assets.clone(),
        };
        let weak = Weak::from_retained(delegate);
        capture::fetch_with_profile_cookies(&store, request, move |asset| {
            if let Some(delegate) = weak.load() {
                delegate.finish(token, Ok(asset.unwrap_or_default()));
            }
        });
        Ok(())
    })
}

/// Closes a session; closing one that is not open does nothing. Calls still in
/// flight answer `capture-session-closed`.
pub(super) fn close(id: &str) {
    let closed = CAPTURE_SESSIONS.with(|sessions| sessions.borrow_mut().remove(id));
    drop(closed);
}

/// Closes a session from inside one of its own WebKit callbacks: its slot is
/// released now, its view torn down after the callback has returned.
fn close_deferring_teardown(id: &str) {
    let Some(session) = CAPTURE_SESSIONS.with(|sessions| sessions.borrow_mut().remove(id)) else {
        return;
    };
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let session = dispatch2::MainThreadBound::new(session, mtm);
    dispatch2::DispatchQueue::main().exec_async(move || {
        let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
        drop(session.into_inner(mtm));
    });
}

/// Closes every session (application shutdown).
pub(super) fn shutdown() {
    let closed: Vec<CaptureSession> =
        CAPTURE_SESSIONS.with(|sessions| sessions.borrow_mut().drain().map(|(_, s)| s).collect());
    drop(closed);
}

/// How many sessions are open. Observed only by the native probe.
#[allow(dead_code)]
pub(super) fn open_count() -> usize {
    CAPTURE_SESSIONS.with(|sessions| sessions.borrow().len())
}

/// A borderless window far off every screen, never made key or main, kept
/// out of the Window menu, window cycling and Mission Control.
fn offscreen_window(mtm: MainThreadMarker, size: CGSize) -> Retained<NSWindow> {
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            mtm.alloc(),
            CGRect::new(CGPoint::new(-20_000., -20_000.), size),
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setExcludedFromWindowsMenu(true);
    window.setIgnoresMouseEvents(true);
    window.setHasShadow(false);
    window.setOpaque(false);
    window.setBackgroundColor(Some(&NSColor::clearColor()));
    window.setCollectionBehavior(
        NSWindowCollectionBehavior::Transient
            | NSWindowCollectionBehavior::IgnoresCycle
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    window
}

/// WebKit treats a web view whose window is not on screen as a hidden page:
/// `requestAnimationFrame` and rendering updates stop, which the capture's
/// stability waits and every snapshot depend on. So the window IS ordered in —
/// behind every other window, fully transparent, at an origin no screen covers
/// — and WebKit's window-occlusion detection is switched off for this view, so
/// a window that is in the window list counts as visible however covered it is.
/// MEASURED with `examples/browser_probe.rs`: left unordered, or ordered in with
/// occlusion detection on, a closure awaiting one `requestAnimationFrame` never
/// answers (`evaluate-timeout`); with both, it answers and the page reports
/// `visibilityState` `visible`.
fn present_offscreen(window: &NSWindow) {
    window.setAlphaValue(0.);
    window.orderBack(None);
    if let Some(view) = window.contentView() {
        if view.respondsToSelector(sel!(_setWindowOcclusionDetectionEnabled:)) {
            let _: () = unsafe { msg_send![&*view, _setWindowOcclusionDetectionEnabled: false] };
        }
    }
}

/// Which of the WebKit overrides a session relies on this system offers.
struct WebKitSupport {
    /// Without it an off-screen session cannot render: `open` refuses with
    /// `capture-session-unsupported` rather than time out on every call.
    occlusion_override: bool,
    /// Without it the page keeps the screen's backing scale (warned, not fatal).
    scale_override: bool,
}
fn webkit_support() -> WebKitSupport {
    let class = WKWebView::class();
    WebKitSupport {
        occlusion_override: class.responds_to(sel!(_setWindowOcclusionDetectionEnabled:)),
        scale_override: class.responds_to(sel!(_setOverrideDeviceScaleFactor:)),
    }
}

/// The page's `devicePixelRatio`. An off-screen window has no screen of its
/// own to take a backing scale from, so the web view is told the scale through
/// WebKit's device-scale override where the system WebKit offers it; where it
/// does not, the page keeps the backing scale of the screen AppKit assigns.
/// MEASURED on a Retina display: a requested 1 reports `devicePixelRatio` 1 and
/// snapshots at 1 px per CSS px; a requested 2 reports 2 and snapshots at 2.
fn override_device_scale(view: &WKWebView, pixel_ratio: f64) {
    let selector = sel!(_setOverrideDeviceScaleFactor:);
    if view.respondsToSelector(selector) {
        let _: () = unsafe { msg_send![view, _setOverrideDeviceScaleFactor: pixel_ratio] };
    }
}

/// A snapshot of an isolated region must keep the page's own alpha, the way
/// the server's `omitBackground` screenshot does: a rounded element's corners,
/// a drop shadow's falloff and a transparent iframe document stay transparent.
/// A `WKWebView` paints an opaque backdrop (white, or dark under a dark
/// `color-scheme`) under every document, and its snapshots include it; only
/// this view's background is switched off — the visible guest keeps its own.
/// MEASURED with a Swift probe of this window and view setup: by default a
/// rounded element's snapshot corner reads `1,1,1,1`; after
/// `_setDrawsBackground:NO` it reads `0,0,0,0` (KVC `drawsBackground` resolves
/// to the same selector), while a clear `underPageBackgroundColor` alone
/// changes nothing. Set before the first load, so no frame is drawn opaque.
fn clear_view_background(view: &WKWebView) {
    let selector = sel!(_setDrawsBackground:);
    if view.respondsToSelector(selector) {
        let _: () = unsafe { msg_send![view, _setDrawsBackground: false] };
    } else {
        eprintln!(
            "[crystal-native] capture session: this WebKit cannot switch off the view background; region snapshots keep an opaque backdrop"
        );
    }
}

fn validate_viewport(width: u32, height: u32, pixel_ratio: f64) -> Result<(), String> {
    let edge = 1..=MAX_VIEWPORT_EDGE;
    if edge.contains(&width)
        && edge.contains(&height)
        && pixel_ratio.is_finite()
        && pixel_ratio > 0.
        && pixel_ratio <= MAX_PIXEL_RATIO
    {
        Ok(())
    } else {
        Err("invalid-viewport".into())
    }
}

fn evaluate_timeout(timeout_ms: u32) -> Result<Duration, String> {
    if (1..=MAX_EVALUATE_MS).contains(&timeout_ms) {
        Ok(Duration::from_millis(u64::from(timeout_ms)))
    } else {
        Err("invalid-timeout".into())
    }
}

/// `navigation-failed:<status>` for an HTTP status the page cannot be captured from.
fn status_failure(status: isize) -> Option<String> {
    (status >= 400).then(|| format!("navigation-failed:{status}"))
}

/// The function body `callAsyncJavaScript` runs: the caller's function
/// expression applied to its parsed argument, the awaited result as JSON.
/// `argJson` arrives as a script argument, never spliced into source.
fn evaluate_body(source: &str) -> String {
    format!("return JSON.stringify(await ({source})(JSON.parse(argJson))) ?? 'null';")
}

/// Puts back the root element's own inline `translate` and `transition` that
/// [`shift_body`] saved in the capture world, and its `style` attribute's
/// absence. `translate` goes back first and is flushed before `transition`
/// returns, so a page that transitions its root's `translate` does not animate
/// back from the shifted position. Does nothing when no shift is in place.
/// The `getAttribute` read before `removeAttribute` is load-bearing: WebKit
/// writes the `style` attribute from the inline declarations lazily, and
/// MEASURED with `browser_probe`, removing it without that read left an empty
/// `style=""` on the root afterwards.
const RESTORE_SHIFT: &str = r#"(() => {
  const shift = globalThis.__crystalSnapshotShift;
  if (!shift) return;
  delete globalThis.__crystalSnapshotShift;
  const html = document.documentElement;
  const put = ([name, value, priority]) => value ? html.style.setProperty(name, value, priority) : html.style.removeProperty(name);
  put(shift.translate);
  getComputedStyle(html).translate;
  put(shift.transition);
  if (!shift.attribute && html.style.length === 0 && html.getAttribute('style') !== null) html.removeAttribute('style');
})"#;

/// The function body that brings `rect` under the viewport without scrolling,
/// answering the document point now at the viewport's top-left (`[x, y]`), or
/// `null` when the page could not be shifted without its scroll moving.
///
/// A rect already wholly in view (within [`SNAPSHOT_SLACK`]) is left alone,
/// and the answer is the current scroll — so a `position: fixed` element,
/// always in view at the scroll it was measured at, is photographed in place.
/// Any other rect picks the same origin `scrollTo` would land on (clamped to
/// the scroll range, so the rect still fits when it sits at the document's
/// end) and translates the root element by `scroll − origin` instead of
/// scrolling there. `translate` applies outside a root's own `transform` and
/// is composed with any `translate` it already has, so the shift is a pure
/// offset of the whole document. No scroll event fires and no scroll-driven
/// state runs. Because the origin never passes the scroll range, the shifted
/// content still covers the scroll position; should the scroll move anyway,
/// the shift is undone, the scroll put back, and the answer is `null`.
fn shift_body(rect: DocumentRect) -> String {
    format!(
        r#"const html = document.documentElement;
const scroller = document.scrollingElement || html;
const x = window.scrollX, y = window.scrollY;
const width = scroller.clientWidth, height = scroller.clientHeight;
const rect = {{ x: {rx}, y: {ry}, width: {rw}, height: {rh} }};
const slack = {slack};
if (rect.x - x >= -slack && rect.y - y >= -slack && rect.x + rect.width - x <= width + slack && rect.y + rect.height - y <= height + slack) return JSON.stringify([x, y]);
const ox = Math.min(Math.max(rect.x, 0), Math.max(0, scroller.scrollWidth - width));
const oy = Math.min(Math.max(rect.y, 0), Math.max(0, scroller.scrollHeight - height));
const saved = (name) => [name, html.style.getPropertyValue(name), html.style.getPropertyPriority(name)];
globalThis.__crystalSnapshotShift = {{ attribute: html.hasAttribute('style'), translate: saved('translate'), transition: saved('transition') }};
const parts = [];
let depth = 0, part = '';
for (const char of getComputedStyle(html).translate) {{
  if (char === ' ' && depth === 0) {{ parts.push(part); part = ''; continue; }}
  if (char === '(') depth++;
  if (char === ')') depth--;
  part += char;
}}
if (part && part !== 'none') parts.push(part);
const [tx = '0px', ty = '0px', tz] = parts;
html.style.setProperty('transition', 'none', 'important');
html.style.setProperty('translate', `calc(${{tx}} + ${{x - ox}}px) calc(${{ty}} + ${{y - oy}}px)${{tz ? ' ' + tz : ''}}`, 'important');
if (window.scrollX !== x || window.scrollY !== y) {{
  {restore}();
  window.scrollTo(x, y);
  return 'null';
}}
return JSON.stringify([ox, oy]);"#,
        rx = rect.x,
        ry = rect.y,
        rw = rect.width,
        rh = rect.height,
        slack = SNAPSHOT_SLACK,
        restore = RESTORE_SHIFT,
    )
}

/// What an `evaluate` completion answers: the JSON string, or why not.
fn evaluate_result(value: *mut AnyObject, error: *mut NSError) -> Result<String, String> {
    if let Some(error) = unsafe { error.as_ref() } {
        let message = error
            .userInfo()
            .objectForKey(&NSString::from_str("WKJavaScriptExceptionMessage"))
            .and_then(|value| value.downcast::<NSString>().ok())
            .map(|value| value.to_string())
            .unwrap_or_else(|| error.localizedDescription().to_string());
        return Err(format!("evaluate-failed:{message}"));
    }
    let Some(value) = (unsafe { value.as_ref() }) else {
        return Ok("null".into());
    };
    let text = value
        .downcast_ref::<NSString>()
        .ok_or("evaluate-failed:the result is not JSON")?;
    if !capture::within_capture_limits(text.len()) {
        return Err("capture-too-large".into());
    }
    Ok(text.to_string())
}

/// `rect` (document CSS px) in the web view's own points once the document is
/// scrolled to `scroll`, or `None` unless it lies wholly inside `viewport`.
fn viewport_rect(
    rect: DocumentRect,
    scroll: (f64, f64),
    zoom: f64,
    viewport: (f64, f64),
) -> Option<CGRect> {
    if !(zoom.is_finite() && zoom > 0. && scroll.0.is_finite() && scroll.1.is_finite()) {
        return None;
    }
    let x = (rect.x - scroll.0) * zoom;
    let y = (rect.y - scroll.1) * zoom;
    let (width, height) = (rect.width * zoom, rect.height * zoom);
    let inside = x >= -SNAPSHOT_SLACK
        && y >= -SNAPSHOT_SLACK
        && x + width <= viewport.0 + SNAPSHOT_SLACK
        && y + height <= viewport.1 + SNAPSHOT_SLACK;
    inside.then(|| CGRect::new(CGPoint::new(x, y), CGSize::new(width, height)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> DocumentRect {
        DocumentRect {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn every_call_kind_has_a_deadline_shorter_than_the_idle_clock() {
        // Idle never reclaims a session mid-call, so each call kind must end
        // on its own: open by `load_timeout`, evaluate by its bounded
        // `timeoutMs`, snapshot and fetch by `call_timeout`.
        let config = SessionConfig::default();
        assert_eq!(config.idle, Duration::from_secs(60));
        assert!(config.load_timeout < config.idle);
        assert!(config.call_timeout < config.idle);
        assert!(
            config.call_timeout > Duration::from_secs(10),
            "longer than one asset fetch's own network timeout"
        );
    }

    #[test]
    fn viewports_are_bounded_and_finite() {
        assert!(validate_viewport(1440, 900, 2.).is_ok());
        assert!(validate_viewport(1, 1, 1.).is_ok());
        assert!(validate_viewport(MAX_VIEWPORT_EDGE, MAX_VIEWPORT_EDGE, MAX_PIXEL_RATIO).is_ok());
        for (width, height, ratio) in [
            (0, 900, 1.),
            (1440, 0, 1.),
            (MAX_VIEWPORT_EDGE + 1, 900, 1.),
            (1440, 900, 0.),
            (1440, 900, -1.),
            (1440, 900, f64::NAN),
            (1440, 900, f64::INFINITY),
            (1440, 900, MAX_PIXEL_RATIO + 0.5),
        ] {
            assert_eq!(
                validate_viewport(width, height, ratio).unwrap_err(),
                "invalid-viewport",
                "{width}x{height}@{ratio}"
            );
        }
    }

    #[test]
    fn evaluate_timeouts_are_positive_and_bounded() {
        assert_eq!(evaluate_timeout(1).unwrap(), Duration::from_millis(1));
        assert_eq!(
            evaluate_timeout(MAX_EVALUATE_MS).unwrap(),
            Duration::from_millis(u64::from(MAX_EVALUATE_MS))
        );
        assert_eq!(evaluate_timeout(0).unwrap_err(), "invalid-timeout");
        assert_eq!(
            evaluate_timeout(MAX_EVALUATE_MS + 1).unwrap_err(),
            "invalid-timeout"
        );
    }

    #[test]
    fn only_error_statuses_fail_the_open() {
        assert_eq!(status_failure(200), None);
        assert_eq!(status_failure(304), None);
        assert_eq!(status_failure(399), None);
        assert_eq!(
            status_failure(404).as_deref(),
            Some("navigation-failed:404")
        );
        assert_eq!(
            status_failure(503).as_deref(),
            Some("navigation-failed:503")
        );
    }

    #[test]
    fn the_argument_is_passed_not_spliced() {
        let body = evaluate_body("(arg) => arg.value");
        assert_eq!(
            body,
            "return JSON.stringify(await ((arg) => arg.value)(JSON.parse(argJson))) ?? 'null';"
        );
    }

    #[test]
    fn a_rect_is_translated_by_the_scroll_and_must_fit_the_viewport() {
        // Scrolled exactly to the rect: it starts at the viewport origin.
        let visible = viewport_rect(
            rect(100., 2000., 300., 200.),
            (100., 2000.),
            1.,
            (1440., 900.),
        )
        .unwrap();
        assert_eq!(
            (
                visible.origin.x,
                visible.origin.y,
                visible.size.width,
                visible.size.height
            ),
            (0., 0., 300., 200.)
        );
        // The page could not scroll that far (end of the document): offset, still inside.
        let visible =
            viewport_rect(rect(0., 2500., 300., 200.), (0., 2100.), 1., (1440., 900.)).unwrap();
        assert_eq!((visible.origin.x, visible.origin.y), (0., 400.));
        // Page zoom scales CSS px into points.
        let visible =
            viewport_rect(rect(10., 10., 100., 50.), (0., 0.), 2., (1440., 900.)).unwrap();
        assert_eq!(
            (visible.origin.x, visible.size.width, visible.size.height),
            (20., 200., 100.)
        );
        // Taller than the viewport, or cut off by it: unavailable.
        assert!(viewport_rect(rect(0., 0., 300., 901.), (0., 0.), 1., (1440., 900.)).is_none());
        assert!(viewport_rect(rect(0., 800., 300., 200.), (0., 0.), 1., (1440., 900.)).is_none());
        // Half a point of fractional layout is tolerated.
        assert!(
            viewport_rect(rect(-0.4, 0., 1440.4, 900.4), (0., 0.), 1., (1440., 900.)).is_some()
        );
        // A degenerate zoom or scroll answers nothing.
        assert!(viewport_rect(rect(0., 0., 1., 1.), (0., 0.), 0., (1440., 900.)).is_none());
        assert!(viewport_rect(rect(0., 0., 1., 1.), (f64::NAN, 0.), 1., (1440., 900.)).is_none());
    }

    #[test]
    fn a_shift_targets_the_rect_without_scrolling() {
        let body = shift_body(rect(12.5, 3000., 10., 10.));
        assert!(
            body.contains("const rect = { x: 12.5, y: 3000, width: 10, height: 10 };"),
            "{body}"
        );
        assert!(body.contains("const slack = 0.5;"), "{body}");
        // Bringing the rect under the viewport never scrolls the document: the
        // one scroll it can issue puts back a scroll that moved anyway.
        assert_eq!(body.matches("scrollTo(").count(), 1, "{body}");
        assert!(body.contains("window.scrollTo(x, y);"), "{body}");
        assert!(
            !body.contains("scrollBy(") && !body.contains("scrollIntoView("),
            "{body}"
        );
        assert!(
            body.contains(RESTORE_SHIFT),
            "the restore travels inside: {body}"
        );
    }
}
