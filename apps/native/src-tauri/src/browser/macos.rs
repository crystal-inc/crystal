//! Main-thread-owned WKWebView guests. No IPC or app schemes; the only injected
//! script is the capture bridge, confined to its own content world (`capture.rs`).
use super::asset_fetch::{self, AssetPolicy};
use super::capture::{self, CaptureHandler, PendingReply, Reply, StoredCookie};
use super::{
    BrowserEvent, BrowserHtmlDocument, BrowserRect, BrowserState, PickedElement, PickerAction,
};
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, ProtocolObject},
    sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSEvent, NSEventModifierFlags, NSMenu, NSPasteboard, NSView, NSWindowDidBecomeKeyNotification,
    NSWindowDidResignKeyNotification, NSWindowDidUpdateNotification,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{
    NSArray, NSDictionary, NSError, NSHTTPCookie, NSKeyValueObservingOptions, NSNotification,
    NSNotificationCenter, NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSString,
    NSURLRequest, NSURL, NSUUID,
};
use objc2_quartz_core::CACornerMask;
use objc2_web_kit::*;
use sha2::{Digest, Sha256};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::c_void,
    ptr::NonNull,
    time::Duration,
};
use tauri::{ipc::Channel, Manager};

const KEYS: [&str; 5] = ["URL", "title", "loading", "canGoBack", "canGoForward"];
thread_local! {
    static SESSIONS: RefCell<HashMap<String, Guest>> = RefCell::new(HashMap::new());
    // Retain one guest-only store also on macOS13, so browser tabs share a login.
    static PROFILE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
}
struct DelegateState {
    view: Cell<*const WKWebView>, // non-owning; cleared before the owner releases view
    main_view: Cell<*const WKWebView>, // retained by Guest; cleared before owner teardown
    channel: Channel<BrowserEvent>,
    persistent: bool,
    error: RefCell<Option<String>>,
    error_url: RefCell<Option<String>>,
    requested_url: RefCell<Option<String>>,
    preview: RefCell<Option<BrowserHtmlDocument>>,
    notice: RefCell<Option<String>>,
    last: RefCell<Option<BrowserState>>,
    denied_origins: Vec<url::Origin>,
    closed: Cell<bool>,
    /// Bumped on every committed main-frame navigation; see `BrowserState`.
    document_id: Cell<u64>,
    /// Reported by the capture world; a new document starts not picking.
    picking: Cell<bool>,
    /// The editor is still working on a capture of this document: pill
    /// actions are refused (and Copy leaves the pasteboard alone) until it ends.
    picker_busy: Cell<bool>,
    /// Captures in flight, by token. Only a capture of the CURRENT document may
    /// ask the native side for pixels or bytes.
    captures: RefCell<HashMap<u64, PendingCapture>>,
    next_capture: Cell<u64>,
    /// Retained here so it lives exactly as long as this guest.
    handler: RefCell<Option<Retained<CaptureHandler>>>,
    capture_config: CaptureConfig,
    /// The guest's own `navigator.userAgent`, read at the first capture and sent
    /// with native image fetches so servers answer as they do the page.
    user_agent: RefCell<Option<String>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "CrystalBrowserDelegate"]
    #[thread_kind = MainThreadOnly]
    #[ivars = DelegateState]
    struct BrowserDelegate;
    unsafe impl NSObjectProtocol for BrowserDelegate {}
    impl BrowserDelegate {
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        fn changed(&self, _key: &NSString, _object: &AnyObject, _change: &NSDictionary, _context: *mut c_void) { self.emit(); }
        #[unsafe(method(browserWindowUpdated:))]
        fn window_updated(&self, _notification: &NSNotification) {
            let Some(view) = self.view() else { return };
            // This notification owns focus only. Page state has its separate KVO
            // callbacks, so a window redraw need not read or allocate page data.
            if self.ivars().last.borrow().as_ref().is_none_or(|state| state.focused != is_focused(view)) { self.emit(); }
        }
        // Older supported WebKit exposes these permission hooks only as SPI.
        // They are guest-scoped deny callbacks, never grants or preference bypasses.
        #[unsafe(method(_webView:requestGeolocationPermissionForFrame:decisionHandler:))]
        fn geolocation_legacy(&self, _view: &WKWebView, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(objc2::runtime::Bool)>) { self.deny("Location access is unavailable in this browser."); callback.call((objc2::runtime::Bool::NO,)); }
        #[unsafe(method(_webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:))]
        fn geolocation(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) { self.deny("Location access is unavailable in this browser."); callback.call((WKPermissionDecision::Deny,)); }
        #[unsafe(method(webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:))]
        fn geolocation_public(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) { self.deny("Location access is unavailable in this browser."); callback.call((WKPermissionDecision::Deny,)); }
        #[unsafe(method(_webView:requestNotificationPermissionForSecurityOrigin:decisionHandler:))]
        fn notifications(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, callback: &block2::Block<dyn Fn(objc2::runtime::Bool)>) { self.deny("Notifications are unavailable in this browser."); callback.call((objc2::runtime::Bool::NO,)); }
        #[unsafe(method(_webView:queryPermission:forOrigin:completionHandler:))]
        fn permission(&self, _view: &WKWebView, _name: &NSString, _origin: &WKSecurityOrigin, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) { callback.call((WKPermissionDecision::Deny,)); }
        #[unsafe(method(_webView:requestDisplayCapturePermissionForOrigin:initiatedByFrame:withSystemAudio:decisionHandler:))]
        fn display_capture(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, _audio: bool, callback: &block2::Block<dyn Fn(isize)>) { self.deny("Screen capture is unavailable in this browser."); callback.call((0,)); }
        #[unsafe(method(_webView:dragDestinationActionMaskForDraggingInfo:))]
        fn deny_drag(&self, _view: &WKWebView, _drag: &AnyObject) -> usize { self.deny("File uploads are unavailable in this browser."); 0 }
    }
    unsafe impl WKNavigationDelegate for BrowserDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn navigation(&self, _view: &WKWebView, action: &WKNavigationAction, callback: &block2::Block<dyn Fn(WKNavigationActionPolicy)>) {
            unsafe {
                let requested = action.request().URL().and_then(|url| url.absoluteString()).map(|url| url.to_string());
                let subframe = action.targetFrame().is_some_and(|frame| !frame.isMainFrame());
                let valid = requested.as_deref().is_some_and(|url| allowed_url(url, &self.ivars().denied_origins) || (self.ivars().preview.borrow().is_some() && preview_url(url)) || (subframe && matches!(url, "about:blank" | "about:srcdoc")));
                let policy = if action.shouldPerformDownload() {
                    self.deny("Downloads are unavailable in this browser."); WKNavigationActionPolicy::Cancel
                } else if !valid {
                    self.deny("This browser allows web addresses only; Crystal and external app links are blocked."); WKNavigationActionPolicy::Cancel
                } else { if action.targetFrame().is_some_and(|frame| frame.isMainFrame()) { *self.ivars().requested_url.borrow_mut() = requested; } WKNavigationActionPolicy::Allow };
                callback.call((policy,));
            }
        }
        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response(&self, _view: &WKWebView, response: &WKNavigationResponse, callback: &block2::Block<dyn Fn(WKNavigationResponsePolicy)>) {
            unsafe {
                let attachment = response.response().downcast::<objc2_foundation::NSHTTPURLResponse>().is_ok_and(|response| response.valueForHTTPHeaderField(&NSString::from_str("Content-Disposition")).is_some_and(|value| value.to_string().to_ascii_lowercase().starts_with("attachment")));
                let policy = if !response.canShowMIMEType() || attachment { self.deny("Downloads are unavailable in this browser."); WKNavigationResponsePolicy::Cancel } else { WKNavigationResponsePolicy::Allow };
                callback.call((policy,));
            }
        }
        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn became_action_download(&self, _view: &WKWebView, _action: &WKNavigationAction, download: &WKDownload) { self.deny("Downloads are unavailable in this browser."); unsafe { download.cancel(None); } }
        #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
        fn became_response_download(&self, _view: &WKWebView, _response: &WKNavigationResponse, download: &WKDownload) { self.deny("Downloads are unavailable in this browser."); unsafe { download.cancel(None); } }
        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) { *self.ivars().error.borrow_mut() = None; *self.ivars().error_url.borrow_mut() = None; *self.ivars().notice.borrow_mut() = None; self.emit(); }
        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let ivars = self.ivars();
            ivars.document_id.set(ivars.document_id.get() + 1);
            ivars.picking.set(false);
            ivars.picker_busy.set(false);
            // A document left for the page cache keeps its script suspended, so
            // its capture would never answer: it is stale now, not at timeout.
            let current = ivars.document_id.get();
            self.fail_captures(|document_id| document_id != current, "stale-document");
            // A fresh document has no bridge yet, but one restored from the page
            // cache still runs whatever picker it was left with: stop it so the
            // document agrees with the state reported for it.
            evaluate_in_capture_world(view, SET_PICKING_OFF, self.mtm());
            self.emit();
        }
        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) { self.emit(); }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_provisional(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) { self.failure(error); }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) { self.failure(error); }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, _view: &WKWebView) { *self.ivars().error.borrow_mut() = Some("The browser page stopped unexpectedly. Reload to retry.".into()); self.emit(); }
    }
    unsafe impl WKUIDelegate for BrowserDelegate {
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, _capture: WKMediaCaptureType, callback: &block2::Block<dyn Fn(WKPermissionDecision)>) { self.deny("Camera and microphone access are unavailable in this browser."); callback.call((WKPermissionDecision::Deny,)); }
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn upload(&self, _view: &WKWebView, _parameters: &WKOpenPanelParameters, _frame: &WKFrameInfo, callback: &block2::Block<dyn Fn(*const objc2_foundation::NSArray<NSURL>)>) { self.deny("File uploads are unavailable in this browser."); callback.call((std::ptr::null(),)); }
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn popup(&self, _view: &WKWebView, _configuration: &WKWebViewConfiguration, action: &WKNavigationAction, _features: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
            unsafe { if let Some(url) = action.request().URL().and_then(|url| url.absoluteString()) { let url = url.to_string(); if allowed_url(&url, &self.ivars().denied_origins) { if !self.ivars().closed.get() { let _ = self.ivars().channel.send(BrowserEvent::OpenUrl { url }); } } else { self.deny("The requested popup address is blocked."); } } }
            None
        }
    }
);
impl BrowserDelegate {
    fn focus_address(&self) {
        if self.ivars().closed.get() {
            return;
        }
        // Guest owns the retained main view for this delegate's entire lifetime.
        // This callback runs on the native main thread, before teardown clears it.
        let Some(main) = (unsafe { self.ivars().main_view.get().as_ref() }) else {
            return;
        };
        let Some(window) = main.window() else {
            return;
        };
        if window.makeFirstResponder(Some(main)) {
            self.emit();
            let _ = self.ivars().channel.send(BrowserEvent::FocusAddress);
        } else {
            self.deny("The address bar could not receive keyboard focus.");
        }
    }
    fn view(&self) -> Option<&WKWebView> {
        if self.ivars().closed.get() {
            None
        } else {
            unsafe { self.ivars().view.get().as_ref() }
        }
    }
    fn emit(&self) {
        let Some(view) = self.view() else { return };
        let state = unsafe {
            BrowserState {
                url: view
                    .URL()
                    .and_then(|url| url.absoluteString())
                    .map(|url| url.to_string())
                    .filter(|url| !preview_url(url)),
                preview_title: self
                    .ivars()
                    .preview
                    .borrow()
                    .as_ref()
                    .filter(|_| {
                        view.URL()
                            .and_then(|url| url.absoluteString())
                            .is_none_or(|url| preview_url(&url.to_string()))
                    })
                    .map(|document| document.title.clone()),
                title: view
                    .title()
                    .map(|title| title.to_string())
                    .unwrap_or_default(),
                loading: view.isLoading(),
                can_go_back: view.canGoBack(),
                can_go_forward: view.canGoForward(),
                error: self.ivars().error.borrow().clone(),
                error_url: self
                    .ivars()
                    .error_url
                    .borrow()
                    .clone()
                    .filter(|url| !preview_url(url)),
                notice: self.ivars().notice.borrow().clone(),
                focused: is_focused(view),
                profile_persistent: self.ivars().persistent,
                document_id: self.ivars().document_id.get(),
                picking: self.ivars().picking.get(),
            }
        };
        if self.ivars().last.borrow().as_ref() != Some(&state) {
            *self.ivars().last.borrow_mut() = Some(state.clone());
            let _ = self.ivars().channel.send(BrowserEvent::State { state });
        }
    }
    /// A message from the capture world. Every path replies exactly once: the
    /// page's `postMessage` promise stays pending until it does.
    fn on_capture_message(&self, message: &WKScriptMessage, reply: &Reply) {
        let ivars = self.ivars();
        let body = unsafe { message.body() };
        let body = capture::body_to_json(&body);
        let body = body.as_ref().filter(|_| !ivars.closed.get());
        match body.and_then(|body| body["type"].as_str()) {
            Some("picking") => {
                if let Some(on) = body.and_then(|body| body["on"].as_bool()) {
                    ivars.picking.set(on);
                    self.emit();
                }
            }
            Some("selection") => {
                let selection = body.and_then(|body| {
                    serde_json::from_value::<Option<PickedElement>>(body["selection"].clone()).ok()
                });
                if let Some(selection) = selection {
                    let _ = ivars.channel.send(BrowserEvent::Selection {
                        document_id: ivars.document_id.get(),
                        selection,
                    });
                }
            }
            Some("action") => {
                let busy = ivars.picker_busy.get();
                if let Some(action) =
                    body.and_then(|body| capture::admitted_picker_action(body, busy))
                {
                    if action == PickerAction::Copy {
                        // The press happened in the guest, so the editor document
                        // has no user activation to clear the clipboard with; an
                        // older external copy must not shadow the canvas paste.
                        clear_system_pasteboard();
                    }
                    let _ = ivars.channel.send(BrowserEvent::Action {
                        document_id: ivars.document_id.get(),
                        action,
                    });
                }
            }
            // Pixels and bytes are served only while a capture runs. These two
            // answer later, so the reply is handed over instead of answered here.
            Some("snapshot") if self.capturing() => {
                let rect = body.map(|body| body["rect"].clone()).unwrap_or_default();
                return self.serve_snapshot(&rect, self.host_reply(reply));
            }
            Some("fetch") if self.capturing() => {
                let url = body.and_then(|body| body["url"].as_str());
                return self.serve_fetch(url, self.host_reply(reply));
            }
            _ => {}
        }
        capture::reply_null(reply);
    }
    fn capturing(&self) -> bool {
        let current = self.ivars().document_id.get();
        self.ivars()
            .captures
            .borrow()
            .values()
            .any(|capture| capture.document_id == current)
    }
    /// Answers one capture, once; later answers for the same token are dropped.
    fn finish_capture(&self, token: u64, result: Result<String, String>) {
        let capture = self.ivars().captures.borrow_mut().remove(&token);
        if let Some(capture) = capture {
            (capture.done)(result);
        }
    }
    fn fail_captures(&self, failed: impl Fn(u64) -> bool, error: &str) {
        let tokens: Vec<u64> = self
            .ivars()
            .captures
            .borrow()
            .iter()
            .filter(|(_, capture)| failed(capture.document_id))
            .map(|(token, _)| *token)
            .collect();
        for token in tokens {
            self.finish_capture(token, Err(error.to_string()));
        }
    }
    fn host_reply(&self, reply: &Reply) -> HostReply {
        // The page that asked; a frame preview (about:blank) is an opaque origin.
        let page_origin = self
            .view()
            .and_then(|view| unsafe { view.URL() })
            .and_then(|url| url.absoluteString())
            .and_then(|url| url::Url::parse(&url.to_string()).ok())
            .map(|url| url.origin())
            .unwrap_or_else(url::Origin::new_opaque);
        HostReply {
            reply: PendingReply::new(reply),
            delegate: objc2::rc::Weak::new(self),
            document_id: self.ivars().document_id.get(),
            page_origin,
        }
    }
    /// A PNG of a fully visible viewport rect, in CSS px. The bundle only asks
    /// for rects it measured inside the viewport; anything else is refused.
    fn serve_snapshot(&self, rect: &serde_json::Value, reply: HostReply) {
        let value = |key: &str| rect[key].as_f64().filter(|value| value.is_finite());
        let (Some(x), Some(y), Some(width), Some(height), Some(view)) = (
            value("x"),
            value("y"),
            value("width"),
            value("height"),
            self.view(),
        ) else {
            return reply.answer(None);
        };
        // CSS px are points at the default zoom; the page zoom scales both.
        let zoom = unsafe { view.pageZoom() };
        let bounds = view.bounds();
        let rect = CGRect::new(
            CGPoint::new(x * zoom, y * zoom),
            CGSize::new(width * zoom, height * zoom),
        );
        // Half a point absorbs the page's fractional layout.
        const SLACK: f64 = 0.5;
        let visible = zoom.is_finite()
            && zoom > 0.
            && width > 0.
            && height > 0.
            && rect.origin.x >= -SLACK
            && rect.origin.y >= -SLACK
            && rect.origin.x + rect.size.width <= bounds.size.width + SLACK
            && rect.origin.y + rect.size.height <= bounds.size.height + SLACK;
        if !visible {
            return reply.answer(None);
        }
        let config = unsafe { WKSnapshotConfiguration::new(self.mtm()) };
        unsafe {
            config.setRect(rect);
            config.setAfterScreenUpdates(false);
        }
        let pending = RefCell::new(Some(reply));
        let done = block2::RcBlock::new(
            move |image: *mut objc2_app_kit::NSImage, error: *mut NSError| {
                let Some(reply) = pending.borrow_mut().take() else {
                    return;
                };
                let image = unsafe { image.as_ref() }.filter(|_| error.is_null());
                reply.answer(image.and_then(capture::png_data_url));
            },
        );
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(Some(&config), &done) };
    }
    /// An image the page could not read itself, fetched natively with the guest
    /// profile's cookies. `asset_fetch` owns which addresses are reachable.
    fn serve_fetch(&self, url: Option<&str>, reply: HostReply) {
        let ivars = self.ivars();
        let url = url
            .and_then(|url| tauri::Url::parse(url).ok())
            .filter(|url| asset_fetch::target_allowed(url, &ivars.capture_config.assets));
        let (Some(url), Some(view)) = (url, self.view()) else {
            return reply.answer(None);
        };
        let store = unsafe { view.configuration().websiteDataStore().httpCookieStore() };
        let policy = ivars.capture_config.assets.clone();
        let page_origin = reply.page_origin.clone();
        let user_agent = ivars.user_agent.borrow().clone();
        let pending = RefCell::new(Some(reply));
        let with_cookies = block2::RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
            let Some(reply) = pending.borrow_mut().take() else {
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
                    same_site: capture::same_site_policy(
                        cookie
                            .sameSitePolicy()
                            .map(|policy| policy.to_string())
                            .as_deref(),
                    ),
                })
                .collect();
            let cookie = capture::cookie_header(&jar, &url, &page_origin);
            let mtm = MainThreadMarker::new().expect("cookie store completes on the main thread");
            // The reply is main-thread-only; it travels through the fetch bound to it.
            let reply = dispatch2::MainThreadBound::new(reply, mtm);
            let (url, policy, user_agent) = (url.clone(), policy.clone(), user_agent.clone());
            tauri::async_runtime::spawn(async move {
                let image = asset_fetch::fetch_image(url, cookie, user_agent, policy).await;
                dispatch2::DispatchQueue::main().exec_async(move || {
                    let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
                    reply.into_inner(mtm).answer(image);
                });
            });
        });
        unsafe { store.getAllCookies(&with_cookies) };
    }
    fn deny(&self, notice: &str) {
        *self.ivars().notice.borrow_mut() = Some(notice.into());
        self.emit();
    }
    fn failure(&self, error: &NSError) {
        // NSURLErrorCancelled is normal for stop, redirects and replaced loads.
        if !(error.code() == -999 && error.domain().to_string() == "NSURLErrorDomain") {
            *self.ivars().error.borrow_mut() = Some(error.localizedDescription().to_string());
            *self.ivars().error_url.borrow_mut() = error
                .userInfo()
                .objectForKey(&NSString::from_str("NSErrorFailingURLStringKey"))
                .and_then(|value| value.downcast::<NSString>().ok())
                .map(|value| value.to_string())
                .or_else(|| self.ivars().requested_url.borrow().clone());
        }
        self.emit();
    }
}
/// How one guest captures. The application always uses the default; only a
/// native test harness passes another, through the crate-private
/// `create_on_view`. Nothing the trusted document or a page can reach changes it.
#[derive(Clone)]
pub(super) struct CaptureConfig {
    /// Where a capture's native image fetch may go (`asset_fetch.rs`).
    pub(super) assets: AssetPolicy,
    /// A capture that has not answered by then answers `capture-timeout` and
    /// stops being served bytes or pixels.
    pub(super) timeout: Duration,
}
impl Default for CaptureConfig {
    fn default() -> Self {
        Self {
            assets: AssetPolicy::default(),
            timeout: Duration::from_secs(15),
        }
    }
}
struct PendingCapture {
    document_id: u64,
    done: Box<dyn FnOnce(Result<String, String>)>,
}
/// A bundle request answered after the message callback returned. It carries
/// the document it was asked for and answers null unless the guest is still
/// open on that document with a capture running.
struct HostReply {
    reply: PendingReply,
    delegate: objc2::rc::Weak<BrowserDelegate>,
    document_id: u64,
    /// Lax/Strict cookies go only to assets on this origin (`cookie_header`).
    page_origin: url::Origin,
}
impl HostReply {
    fn answer(self, value: Option<String>) {
        let current = self.delegate.load().is_some_and(|delegate| {
            let ivars = delegate.ivars();
            !ivars.closed.get()
                && ivars.document_id.get() == self.document_id
                && delegate.capturing()
        });
        self.reply.answer(value.filter(|_| current).as_deref());
    }
}
fn is_focused(view: &WKWebView) -> bool {
    if view.isHidden() {
        return false;
    }
    let Some(window) = view.window() else {
        return false;
    };
    if !window.isKeyWindow() {
        return false;
    }
    window
        .firstResponder()
        .and_then(|responder| responder.downcast::<NSView>().ok())
        .is_some_and(|responder| responder.isDescendantOf(view))
}
fn allowed_url(value: &str, denied: &[url::Origin]) -> bool {
    let full_scheme = value
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("http://"))
        || value
            .get(..8)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"));
    if !full_scheme {
        return false;
    }
    url::Url::parse(value).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && !denied.contains(&url.origin())
    })
}
/// A ⌘ key equivalent the guest answers itself while it holds keyboard focus.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GuestShortcut {
    FocusAddress,
    Reload,
    Back,
    Forward,
    TogglePicking,
}
/// Maps the key a ⌘ press produced (`charactersIgnoringModifiers`, which keeps
/// Shift's case) to the guest's own shortcut. ⇧⌘C toggles the element picker,
/// the same binding the editor uses while it holds focus.
fn guest_shortcut(key: &str, shift: bool) -> Option<GuestShortcut> {
    match key.to_ascii_lowercase().as_str() {
        "l" => Some(GuestShortcut::FocusAddress),
        "r" => Some(GuestShortcut::Reload),
        "[" => Some(GuestShortcut::Back),
        "]" => Some(GuestShortcut::Forward),
        "c" if shift => Some(GuestShortcut::TogglePicking),
        _ => None,
    }
}
// Native shortcuts stay with the actual first-responder surface. No guest JS
// bridge is needed to focus the address control in the trusted document.
define_class!(
    #[unsafe(super(WKWebView))]
    #[name = "CrystalBrowserView"]
    #[thread_kind = MainThreadOnly]
    #[ivars = Cell<*const BrowserDelegate>]
    struct BrowserView;
    unsafe impl NSObjectProtocol for BrowserView {}
    impl BrowserView {
        #[unsafe(method(performKeyEquivalent:))]
        fn key_equivalent(&self, event: &NSEvent) -> objc2::runtime::Bool {
            let flags = event.modifierFlags();
            if is_focused(self) && flags.contains(NSEventModifierFlags::Command) && !flags.intersects(NSEventModifierFlags::Control | NSEventModifierFlags::Option) {
                let key = event.charactersIgnoringModifiers().map(|key| key.to_string()).unwrap_or_default();
                if let Some(shortcut) = guest_shortcut(&key, flags.contains(NSEventModifierFlags::Shift)) {
                    unsafe { match shortcut {
                        GuestShortcut::FocusAddress => { if let Some(delegate) = self.ivars().get().as_ref() { delegate.focus_address(); } },
                        GuestShortcut::Reload => { if let Some(delegate) = self.ivars().get().as_ref() { reload_view(self, delegate); } },
                        GuestShortcut::Back => { self.goBack(); },
                        GuestShortcut::Forward => { self.goForward(); },
                        // The page holds keyboard focus after a pick, so the
                        // editor's own shortcut never sees this key: toggle the
                        // picker here, from the state the capture world reported.
                        GuestShortcut::TogglePicking => {
                            if let Some(delegate) = self.ivars().get().as_ref() {
                                let script = if delegate.ivars().picking.get() { SET_PICKING_OFF } else { SET_PICKING_ON };
                                evaluate_in_capture_world(self, script, self.mtm());
                            }
                        },
                    } }
                    return objc2::runtime::Bool::YES;
                }
            }
            unsafe { msg_send![super(self), performKeyEquivalent: event] }
        }
        // WebKit's native context menu can start Save Image/Download directly,
        // bypassing navigation policy. Keep file transfers unavailable in v1.
        #[unsafe(method_id(menuForEvent:))]
        fn menu_for_event(&self, _event: &NSEvent) -> Option<Retained<NSMenu>> { None }
    }
);
struct Guest {
    view: Retained<BrowserView>,
    main_view: Retained<WKWebView>,
    delegate: Retained<BrowserDelegate>,
}
impl Drop for Guest {
    fn drop(&mut self) {
        let mtm = MainThreadMarker::new().expect("guest destruction must run on the main thread");
        self.view.ivars().set(std::ptr::null());
        self.delegate.ivars().closed.set(true);
        self.delegate
            .fail_captures(|_| true, "Browser session is closed");
        self.delegate.ivars().view.set(std::ptr::null());
        self.delegate.ivars().main_view.set(std::ptr::null());
        if let Some(handler) = self.delegate.ivars().handler.borrow_mut().take() {
            handler.detach();
        }
        if is_focused(&self.view) {
            if let Some(window) = self.view.window() {
                window.makeFirstResponder(Some(&self.main_view));
            }
        }
        unsafe {
            for key in KEYS {
                self.view
                    .removeObserver_forKeyPath(&self.delegate, &NSString::from_str(key));
            }
            NSNotificationCenter::defaultCenter().removeObserver(&self.delegate);
            capture::uninstall(mtm, &self.view.configuration().userContentController());
            self.view.setNavigationDelegate(None);
            self.view.setUIDelegate(None);
            self.view.stopLoading();
            self.view.removeFromSuperview();
        }
    }
}
fn profile(identifier: &str) -> Retained<WKWebsiteDataStore> {
    PROFILE.with(|profile| {
        let mut profile = profile.borrow_mut();
        profile.get_or_insert_with(|| unsafe {
            if objc2::available!(macos = 14.0) {
                let hash = Sha256::digest(format!("{identifier}/browser-profile/v1"));
                let uuid = format!("{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-4{:01x}{:02x}-a{:01x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}", hash[0],hash[1],hash[2],hash[3],hash[4],hash[5],hash[6]&15,hash[7],hash[8]&15,hash[9],hash[10],hash[11],hash[12],hash[13],hash[14],hash[15]);
                let uuid = NSUUID::initWithUUIDString(NSUUID::alloc(), &NSString::from_str(&uuid)).expect("valid profile UUID");
                WKWebsiteDataStore::dataStoreForIdentifier(&uuid, MainThreadMarker::new().expect("profile main thread"))
            } else { WKWebsiteDataStore::nonPersistentDataStore(MainThreadMarker::new().expect("profile main thread")) }
        }).clone()
    })
}
pub fn create(
    app: &tauri::AppHandle,
    id: String,
    initial_url: Option<String>,
    initial_html: Option<BrowserHtmlDocument>,
    channel: Channel<BrowserEvent>,
) -> Result<(), String> {
    let main = app
        .state::<crate::AppState>()
        .native_webview
        .lock()
        .map_err(|_| "Main webview state is unavailable")?
        .ok_or("Main webview is unavailable")?;
    // The trusted runtime retains main. Clone a strong reference on its main thread.
    let main_view =
        unsafe { Retained::retain(main as *mut WKWebView) }.ok_or("Main webview is unavailable")?;
    let mut denied_origins = Vec::new();
    if let Some(url) = app.config().build.dev_url.as_ref() {
        denied_origins.push(url.origin());
    }
    create_on_view(
        main_view,
        &app.config().identifier,
        denied_origins,
        CaptureConfig::default(),
        id.clone(),
        initial_url,
        channel,
    )?;
    if let Some(document) = initial_html {
        if let Err(error) = load_html(&id, document) {
            let _ = action(&id, "close");
            return Err(error);
        }
    }
    Ok(())
}

/// Native ownership seam also exercised by the real WKWebView probe. Kept
/// crate-private: only the trusted command adapter reaches it in the application.
pub(super) fn create_on_view(
    main_view: Retained<WKWebView>,
    identifier: &str,
    denied_origins: Vec<url::Origin>,
    capture_config: CaptureConfig,
    id: String,
    initial_url: Option<String>,
    channel: Channel<BrowserEvent>,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Browser creation requires the main thread")?;
    if id.is_empty() || id.len() > 256 {
        return Err("Invalid browser session identifier".into());
    }
    if SESSIONS.with(|sessions| sessions.borrow().contains_key(&id)) {
        return Err("Browser session already exists".into());
    }
    let parent = unsafe { main_view.superview() }.ok_or("Main webview has no parent")?;
    if let Some(url) = initial_url.as_ref() {
        if !allowed_url(url, &denied_origins) {
            return Err("Enter a full HTTP or HTTPS web address".into());
        }
    }
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    let profile = profile(identifier);
    unsafe {
        config.setWebsiteDataStore(&profile);
        // WK's macOS UA omits Safari, so sites can serve a legacy, fixed-width
        // layout. Preserve the system WebKit UA and append its frozen Safari
        // compatibility token; keep it stable across resize to retain page state.
        config.setApplicationNameForUserAgent(Some(&NSString::from_str("Safari/605.1.15")));
    }
    // The web view copies its configuration at init, so the bridge goes in first.
    let handler = CaptureHandler::new(mtm);
    let controller = unsafe { config.userContentController() };
    capture::install(mtm, &controller, &handler);
    let view = mtm
        .alloc::<BrowserView>()
        .set_ivars(Cell::new(std::ptr::null()));
    let view: Retained<BrowserView> = unsafe {
        msg_send![super(view), initWithFrame: CGRect::new(CGPoint::new(0.,0.), CGSize::new(1.,1.)), configuration: &*config]
    };
    view.setHidden(true);
    let delegate = mtm.alloc::<BrowserDelegate>().set_ivars(DelegateState {
        view: Cell::new(&*view as &WKWebView as *const WKWebView),
        main_view: Cell::new(Retained::as_ptr(&main_view)),
        channel,
        persistent: unsafe { profile.isPersistent() },
        error: RefCell::new(None),
        error_url: RefCell::new(None),
        requested_url: RefCell::new(None),
        preview: RefCell::new(None),
        notice: RefCell::new(None),
        last: RefCell::new(None),
        denied_origins,
        closed: Cell::new(false),
        document_id: Cell::new(0),
        picking: Cell::new(false),
        picker_busy: Cell::new(false),
        captures: RefCell::new(HashMap::new()),
        next_capture: Cell::new(0),
        handler: RefCell::new(None),
        capture_config,
        user_agent: RefCell::new(None),
    });
    let delegate: Retained<BrowserDelegate> = unsafe { msg_send![super(delegate), init] };
    let weak = objc2::rc::Weak::from_retained(&delegate);
    handler.attach(move |message, reply| match weak.load() {
        Some(delegate) => delegate.on_capture_message(message, reply),
        None => capture::reply_null(reply),
    });
    *delegate.ivars().handler.borrow_mut() = Some(handler);
    view.ivars().set(Retained::as_ptr(&delegate));
    unsafe {
        view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        view.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        for key in KEYS {
            view.addObserver_forKeyPath_options_context(
                &delegate,
                &NSString::from_str(key),
                NSKeyValueObservingOptions::New,
                std::ptr::null_mut(),
            );
        }
        if let Some(window) = main_view.window() {
            for name in [
                NSWindowDidUpdateNotification,
                NSWindowDidResignKeyNotification,
                NSWindowDidBecomeKeyNotification,
            ] {
                NSNotificationCenter::defaultCenter().addObserver_selector_name_object(
                    &delegate,
                    sel!(browserWindowUpdated:),
                    Some(name),
                    Some(&window),
                );
            }
        }
    }
    parent.addSubview(&view);
    delegate.emit();
    SESSIONS.with(|sessions| {
        sessions.borrow_mut().insert(
            id.clone(),
            Guest {
                view,
                main_view,
                delegate,
            },
        );
    });
    if let Some(url) = initial_url {
        navigate(&id, &url)?;
    }
    Ok(())
}
pub fn update_view(id: &str, rect: BrowserRect, visible: bool) -> Result<(), String> {
    if [rect.x, rect.y, rect.width, rect.height]
        .iter()
        .any(|value| !value.is_finite())
        || rect.width < 0.
        || rect.height < 0.
        || !rect.bottom_corner_radius.is_finite()
        || rect.bottom_corner_radius < 0.
    {
        return Err("Invalid browser rectangle".into());
    }
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        let view = &guest.view;
        let main = &guest.main_view;
        // CSS px at the default main-webview zoom equal AppKit logical points.
        // Convert from the actual main WK view, not the first root subview.
        let local = CGRect::new(
            CGPoint::new(
                rect.x,
                if main.isFlipped() {
                    rect.y
                } else {
                    main.bounds().size.height - rect.y - rect.height
                },
            ),
            CGSize::new(rect.width.max(1.), rect.height.max(1.)),
        );
        let parent = unsafe { main.superview() }.ok_or("Main webview has no parent")?;
        let frame = main.convertRect_toView(local, Some(&parent));
        view.setFrame(frame);
        round_bottom_corners(view, rect.bottom_corner_radius);
        let show = visible && rect.width > 0. && rect.height > 0.;
        if !show && is_focused(view) {
            if let Some(window) = view.window() {
                window.makeFirstResponder(Some(main));
            }
        }
        view.setHidden(!show);
        guest.delegate.emit();
        Ok(())
    })
}
/// A native guest cannot be clipped by the DOM above it, so the pane's rounded
/// corners are applied to its own layer. Which layer edge is the visual bottom
/// depends on whether the layer's geometry is flipped, so ask the layer rather
/// than assume WKWebView's orientation.
fn round_bottom_corners(view: &WKWebView, radius: f64) {
    view.setWantsLayer(true);
    let Some(layer) = view.layer() else { return };
    let bottom = if layer.contentsAreFlipped() {
        CACornerMask::LayerMinXMaxYCorner | CACornerMask::LayerMaxXMaxYCorner
    } else {
        CACornerMask::LayerMinXMinYCorner | CACornerMask::LayerMaxXMinYCorner
    };
    layer.setMaskedCorners(bottom);
    layer.setCornerRadius(radius);
    layer.setMasksToBounds(radius > 0.);
}

pub fn navigate(id: &str, value: &str) -> Result<(), String> {
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        if !allowed_url(value, &guest.delegate.ivars().denied_origins) {
            return Err("Enter a full HTTP or HTTPS web address".into());
        }
        let url = NSURL::URLWithString(&NSString::from_str(value)).ok_or("Invalid browser URL")?;
        unsafe {
            guest.view.loadRequest(&NSURLRequest::requestWithURL(&url));
        }
        Ok(())
    })
}
pub fn action(id: &str, action: &str) -> Result<(), String> {
    if action == "close" {
        SESSIONS.with(|sessions| {
            sessions.borrow_mut().remove(id);
        });
        return Ok(());
    }
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        unsafe {
            match action {
                "back" => {
                    guest.view.goBack();
                }
                "forward" => {
                    guest.view.goForward();
                }
                "reload" => {
                    reload_view(&guest.view, &guest.delegate);
                }
                "stop" => guest.view.stopLoading(),
                "focus" => {
                    if !guest.view.isHidden() {
                        if let Some(window) = guest.view.window() {
                            window.makeFirstResponder(Some(&guest.view));
                        }
                    }
                }
                _ => return Err("Unknown browser action".into()),
            }
        }
        guest.delegate.emit();
        Ok(())
    })
}
/// Starts or stops the element picker in the guest's current document.
pub(super) fn set_picking(id: &str, on: bool) -> Result<(), String> {
    run_in_capture_world(
        id,
        if on {
            SET_PICKING_ON
        } else {
            SET_PICKING_OFF
        },
    )
}
const SET_PICKING_ON: &str = "globalThis.__crystalWebCapture?.setPicking(true)";
const SET_PICKING_OFF: &str = "globalThis.__crystalWebCapture?.setPicking(false)";
/// Marks the editor busy with a capture of the guest's current document: the
/// pill shows a spinner and refuses Insert/Copy, and native ignores any pill
/// action that still arrives. Reset when a new document commits.
pub(super) fn set_picker_busy(id: &str, busy: bool) -> Result<(), String> {
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        guest.delegate.ivars().picker_busy.set(busy);
        Ok::<(), String>(())
    })?;
    run_in_capture_world(
        id,
        if busy {
            SET_PICKER_BUSY_ON
        } else {
            SET_PICKER_BUSY_OFF
        },
    )
}
const SET_PICKER_BUSY_ON: &str = "globalThis.__crystalWebCapture?.setBusy(true)";
const SET_PICKER_BUSY_OFF: &str = "globalThis.__crystalWebCapture?.setBusy(false)";
/// Drops the picked element in the guest's current document.
pub(super) fn clear_selection(id: &str) -> Result<(), String> {
    run_in_capture_world(id, "globalThis.__crystalWebCapture?.clearSelection()")
}
/// Runs the bundle's `capture(target)` in the guest's current document. An
/// `Err` means nothing started (`invalid-target`, `stale-document` when
/// `document_id` is not the current document, a closed session). Otherwise
/// `done` is called exactly once, on the main thread, with the bundle's
/// `CaptureResponse` JSON or an error: `stale-document` as soon as another
/// document commits, `capture-timeout` once the guest's capture timeout
/// passes, `capture-too-large` above the cap, `capture-failed`, or the
/// closed-session error. Bytes and pixels the bundle asks for while it
/// runs are served only to the document a capture is running in.
pub(super) fn start_capture(
    id: &str,
    target: &str,
    document_id: u64,
    done: impl FnOnce(Result<String, String>) + 'static,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Browser capture requires the main thread")?;
    let target = capture::capture_target(target)?;
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        let ivars = guest.delegate.ivars();
        if ivars.document_id.get() != document_id {
            return Err("stale-document".to_string());
        }
        if ivars.user_agent.borrow().is_none() {
            // Scripts in one view run in order, so this answers before any fetch below.
            let delegate = objc2::rc::Weak::from_retained(&guest.delegate);
            let read = block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
                let agent = unsafe { value.as_ref() }
                    .and_then(|value| value.downcast_ref::<NSString>())
                    .map(|value| value.to_string());
                if let (Some(delegate), Some(agent)) = (delegate.load(), agent) {
                    *delegate.ivars().user_agent.borrow_mut() = Some(agent);
                }
            });
            unsafe {
                guest
                    .view
                    .evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                        &NSString::from_str("navigator.userAgent"),
                        None,
                        &capture::world(mtm),
                        Some(&read),
                    );
            }
        }
        let deadline = dispatch2::DispatchTime::try_from(ivars.capture_config.timeout)
            .map_err(|()| "capture-failed".to_string())?;
        let token = ivars.next_capture.get();
        ivars.next_capture.set(token + 1);
        ivars.captures.borrow_mut().insert(
            token,
            PendingCapture {
                document_id,
                done: Box::new(done),
            },
        );
        // The deadline belongs to the capture, not to whoever awaits it: once it
        // passes, the capture is over for the native side too.
        let expiring =
            dispatch2::MainThreadBound::new(objc2::rc::Weak::from_retained(&guest.delegate), mtm);
        let _ = dispatch2::DispatchQueue::main().after(deadline, move || {
            let mtm = MainThreadMarker::new().expect("main queue runs on the main thread");
            if let Some(delegate) = expiring.into_inner(mtm).load() {
                delegate.finish_capture(token, Err("capture-timeout".to_string()));
            }
        });
        let delegate = objc2::rc::Weak::from_retained(&guest.delegate);
        let completed = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            // A closed guest or a committed navigation has already answered.
            let Some(delegate) = delegate.load() else {
                return;
            };
            let result = if delegate.ivars().document_id.get() != document_id {
                Err("stale-document".to_string())
            } else {
                capture::capture_json(value, error)
            };
            delegate.finish_capture(token, result);
        });
        unsafe {
            guest
                .view
                .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(capture::CAPTURE_SCRIPT),
                    Some(&capture::capture_arguments(target)),
                    None,
                    &capture::world(mtm),
                    Some(&completed),
                );
        }
        Ok(())
    })
}
/// Whether the guest is serving bytes and pixels to a capture of its current
/// document. Observed only by the native probe.
#[allow(dead_code)]
pub(super) fn capturing(id: &str) -> Result<bool, String> {
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        Ok(guest.delegate.capturing())
    })
}
/// Empties the macOS general pasteboard. Called on the main thread, from the
/// capture message handler.
fn clear_system_pasteboard() {
    NSPasteboard::generalPasteboard().clearContents();
}
fn run_in_capture_world(id: &str, script: &str) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Browser control requires the main thread")?;
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        evaluate_in_capture_world(&guest.view, script, mtm);
        Ok(())
    })
}
fn evaluate_in_capture_world(view: &WKWebView, script: &str, mtm: MainThreadMarker) {
    unsafe {
        view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
            &NSString::from_str(script),
            None,
            &capture::world(mtm),
            None,
        );
    }
}
pub fn shutdown() {
    SESSIONS.with(|sessions| sessions.borrow_mut().clear());
    PROFILE.with(|profile| {
        profile.borrow_mut().take();
    });
}

fn preview_url(value: &str) -> bool {
    value.split('#').next() == Some("about:blank")
}

fn reload_view(view: &WKWebView, delegate: &BrowserDelegate) {
    let is_preview = unsafe { view.URL().and_then(|url| url.absoluteString()) }
        .is_none_or(|url| preview_url(&url.to_string()));
    let document = if is_preview {
        delegate.ivars().preview.borrow().clone()
    } else {
        None
    };
    unsafe {
        if let Some(document) = document {
            view.loadHTMLString_baseURL(&NSString::from_str(&document.html), None);
        } else {
            view.reload();
        }
    }
}

pub(super) fn load_html(id: &str, document: BrowserHtmlDocument) -> Result<(), String> {
    document.validate()?;
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        *guest.delegate.ivars().preview.borrow_mut() = Some(document.clone());
        *guest.delegate.ivars().requested_url.borrow_mut() = None;
        *guest.delegate.ivars().error.borrow_mut() = None;
        *guest.delegate.ivars().error_url.borrow_mut() = None;
        *guest.delegate.ivars().notice.borrow_mut() = None;
        unsafe {
            guest
                .view
                .loadHTMLString_baseURL(&NSString::from_str(&document.html), None);
        }
        guest.delegate.emit();
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::{guest_shortcut, GuestShortcut};

    #[test]
    fn shift_command_c_toggles_picking_whatever_its_case() {
        assert_eq!(guest_shortcut("C", true), Some(GuestShortcut::TogglePicking));
        assert_eq!(guest_shortcut("c", true), Some(GuestShortcut::TogglePicking));
    }

    #[test]
    fn command_c_without_shift_stays_copy() {
        assert_eq!(guest_shortcut("c", false), None);
    }

    #[test]
    fn navigation_shortcuts_are_unchanged() {
        assert_eq!(guest_shortcut("l", false), Some(GuestShortcut::FocusAddress));
        assert_eq!(guest_shortcut("r", false), Some(GuestShortcut::Reload));
        assert_eq!(guest_shortcut("[", false), Some(GuestShortcut::Back));
        assert_eq!(guest_shortcut("]", false), Some(GuestShortcut::Forward));
        assert_eq!(guest_shortcut("x", true), None);
    }
}
