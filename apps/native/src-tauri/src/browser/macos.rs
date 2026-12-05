//! Main-thread-owned WKWebView guests. No IPC or app schemes; the only injected
//! script is the picker bridge, confined to its own content world (`capture.rs`).
use super::capture::{self, CaptureHandler, Reply};
use super::{
    BrowserEvent, BrowserHtmlDocument, BrowserOcclusion, BrowserOcclusionKind, BrowserRect,
    BrowserState, PickedElement, PickerAction,
};
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, ProtocolObject},
    sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSEvent, NSEventMask, NSEventModifierFlags, NSMenu, NSPasteboard, NSView,
    NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification,
    NSWindowDidUpdateNotification,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{CGColor, CGMutablePath};
use objc2_foundation::{
    NSDictionary, NSError, NSKeyValueObservingOptions, NSNotification, NSNotificationCenter,
    NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSString, NSURLRequest, NSURL,
    NSUUID,
};
use objc2_quartz_core::{kCAFillRuleEvenOdd, CACornerMask, CAShapeLayer, CATransaction};
use objc2_web_kit::*;
use sha2::{Digest, Sha256};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::c_void,
};
use tauri::{ipc::Channel, Manager};

#[path = "macos/screenshot.rs"]
mod screenshot;

const KEYS: [&str; 5] = ["URL", "title", "loading", "canGoBack", "canGoForward"];
thread_local! {
    static SESSIONS: RefCell<HashMap<String, Guest>> = RefCell::new(HashMap::new());
    // Retain one guest-only store also on macOS13, so browser tabs share a login.
    static PROFILE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
}
struct DelegateState {
    capture: RefCell<Option<std::rc::Rc<screenshot::Capture>>>,
    view: Cell<*const WKWebView>, // non-owning; cleared before the owner releases view
    main_view: Cell<*const WKWebView>, // retained by Guest; cleared before owner teardown
    channel: Channel<BrowserEvent>,
    persistent: bool,
    occlusions: RefCell<Vec<BrowserOcclusion>>,
    backdrops: RefCell<Vec<Retained<CAShapeLayer>>>,
    error: RefCell<Option<String>>,
    error_url: RefCell<Option<String>>,
    requested_url: RefCell<Option<String>>,
    preview: RefCell<Option<BrowserHtmlDocument>>,
    notice: RefCell<Option<String>>,
    last: RefCell<Option<BrowserState>>,
    denied_origins: Vec<url::Origin>,
    closed: Cell<bool>,
    command_held: Cell<bool>,
    modifier_monitor: RefCell<Option<Retained<AnyObject>>>,
    /// Bumped on every committed main-frame navigation; see `BrowserState`.
    document_id: Cell<u64>,
    /// Reported by the capture world; a new document starts not picking.
    picking: Cell<bool>,
    /// The editor is still working on a capture of this document: pill
    /// actions are refused (and Copy leaves the pasteboard alone) until it ends.
    picker_busy: Cell<bool>,
    /// Retained here so it lives exactly as long as this guest.
    handler: RefCell<Option<Retained<CaptureHandler>>>,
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
            self.update_command_hint(NSEvent::modifierFlags_class());
            // This notification owns focus only. Page state has its separate KVO
            // callbacks, so a window redraw need not read or allocate page data.
            if self.ivars().last.borrow().as_ref().is_none_or(|state| state.focused != is_focused(view)) {
                self.emit();
                let _ = self.ivars().channel.send(BrowserEvent::CommandModifier { pressed: self.ivars().command_held.get() });
            }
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
        fn started(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) { self.cancel_capture("page-changed: browser navigated during capture"); *self.ivars().error.borrow_mut() = None; *self.ivars().error_url.borrow_mut() = None; *self.ivars().notice.borrow_mut() = None; self.emit(); }
        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let ivars = self.ivars();
            ivars.document_id.set(ivars.document_id.get() + 1);
            ivars.picking.set(false);
            ivars.picker_busy.set(false);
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
        fn terminated(&self, _view: &WKWebView) { self.cancel_capture("screenshot-failed: browser process stopped"); *self.ivars().error.borrow_mut() = Some("The browser page stopped unexpectedly. Reload to retry.".into()); self.emit(); }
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
    fn update_command_hint(&self, flags: NSEventModifierFlags) {
        let Some(view) = self.view() else { return };
        let pressed = view.window().is_some_and(|window| window.isKeyWindow())
            && flags.contains(NSEventModifierFlags::Command)
            && !flags.intersects(
                NSEventModifierFlags::Control
                    | NSEventModifierFlags::Option
                    | NSEventModifierFlags::Shift,
            );
        if self.ivars().command_held.replace(pressed) != pressed {
            let _ = self
                .ivars()
                .channel
                .send(BrowserEvent::CommandModifier { pressed });
        }
    }
    fn focus_address(&self) {
        self.focus_chrome(BrowserEvent::FocusAddress);
    }
    fn focus_chrome(&self, event: BrowserEvent) {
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
            let _ = self.ivars().channel.send(event);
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
    /// A message from the picker's content world. Every message is
    /// fire-and-forget and answered with null at once.
    fn on_picker_message(&self, message: &WKScriptMessage, reply: &Reply) {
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
            _ => {}
        }
        capture::reply_null(reply);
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
impl BrowserDelegate {
    fn cancel_capture(&self, reason: &str) {
        let capture = self.ivars().capture.borrow().clone();
        if let Some(capture) = capture { capture.cancel(reason, true); }
    }
}
fn is_focused(view: &WKWebView) -> bool {
    if view.isHiddenOrHasHiddenAncestor() {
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
pub(super) fn allowed_url(value: &str, denied: &[url::Origin]) -> bool {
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
    NewTab,
    CloseTab,
    SelectTab(u8),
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
        "t" if !shift => Some(GuestShortcut::NewTab),
        // The editor's tab, not the window: the window menu would otherwise
        // take ⌘W while the page holds focus.
        "w" if !shift => Some(GuestShortcut::CloseTab),
        value if !shift && value.len() == 1 && matches!(value.as_bytes()[0], b'1'..=b'9') => {
            Some(GuestShortcut::SelectTab(value.as_bytes()[0] - b'0'))
        }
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
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, point: CGPoint) -> Option<Retained<NSView>> {
            let covered = unsafe { self.ivars().get().as_ref() }.is_some_and(|delegate| {
                let parent = unsafe { self.superview() };
                let local = self.convertPoint_fromView(point, parent.as_deref());
                delegate.ivars().occlusions.borrow().iter().any(|clip| {
                    let x = local.x.clamp(clip.x + clip.radius, clip.x + clip.width - clip.radius);
                    let y = local.y.clamp(clip.y + clip.radius, clip.y + clip.height - clip.radius);
                    (local.x - x).powi(2) + (local.y - y).powi(2) <= clip.radius.powi(2)
                })
            });
            if covered {
                None
            } else {
                unsafe { msg_send![super(self), hitTest: point] }
            }
        }
        #[unsafe(method(performKeyEquivalent:))]
        fn key_equivalent(&self, event: &NSEvent) -> objc2::runtime::Bool {
            let flags = event.modifierFlags();
            if is_focused(self) && flags.contains(NSEventModifierFlags::Command) && !flags.intersects(NSEventModifierFlags::Control | NSEventModifierFlags::Option) {
                let key = event.charactersIgnoringModifiers().map(|key| key.to_string()).unwrap_or_default();
                if let Some(shortcut) = guest_shortcut(&key, flags.contains(NSEventModifierFlags::Shift)) {
                    unsafe { match shortcut {
                        GuestShortcut::NewTab => { if let Some(delegate) = self.ivars().get().as_ref() { delegate.focus_chrome(BrowserEvent::NewTab); } },
                        GuestShortcut::CloseTab => { if let Some(delegate) = self.ivars().get().as_ref() { delegate.focus_chrome(BrowserEvent::CloseTab); } },
                        GuestShortcut::SelectTab(number) => { if let Some(delegate) = self.ivars().get().as_ref() { delegate.focus_chrome(BrowserEvent::SelectTab { number }); } },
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
// Cutouts pass input through to trusted chrome; the screenshot shield remains interactive.
define_class!(
    #[unsafe(super(NSView))]
    #[name = "CrystalBrowserContainer"]
    #[thread_kind = MainThreadOnly]
    struct BrowserContainer;
    unsafe impl NSObjectProtocol for BrowserContainer {}
    impl BrowserContainer {
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, point: CGPoint) -> Option<Retained<NSView>> {
            let hit: Option<Retained<NSView>> = unsafe { msg_send![super(self), hitTest: point] };
            let container: &NSView = self;
            hit.filter(|view| !std::ptr::eq(&**view, container))
        }
    }
);
struct Guest {
    container: Retained<NSView>,
    view: Retained<BrowserView>,
    main_view: Retained<WKWebView>,
    delegate: Retained<BrowserDelegate>,
    has_pane_viewport: Cell<bool>,
}
impl Drop for Guest {
    fn drop(&mut self) {
        let mtm = MainThreadMarker::new().expect("guest destruction must run on the main thread");
        let capture = self.delegate.ivars().capture.borrow_mut().take();
        if let Some(capture) = capture { capture.close(); }
        if let Some(monitor) = self.delegate.ivars().modifier_monitor.borrow_mut().take() {
            unsafe {
                NSEvent::removeMonitor(&monitor);
            }
        }
        self.view.ivars().set(std::ptr::null());
        self.delegate.ivars().closed.set(true);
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
            self.container.removeFromSuperview();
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
/// Origins no guest may navigate to: the trusted document's own dev server.
pub(super) fn denied_origins(app: &tauri::AppHandle) -> Vec<url::Origin> {
    app.config()
        .build
        .dev_url
        .as_ref()
        .map(|url| url.origin())
        .into_iter()
        .collect()
}
/// A configuration on the shared guest profile, as every guest web view
/// starts — the visible browser and the hidden capture sessions alike, so a
/// page answers both the same way and both carry the same login.
pub(super) fn guest_configuration(
    identifier: &str,
    mtm: MainThreadMarker,
) -> Retained<WKWebViewConfiguration> {
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    unsafe {
        config.setWebsiteDataStore(&profile(identifier));
        // WK's macOS UA omits Safari, so sites can serve a legacy, fixed-width
        // layout. Preserve the system WebKit UA and append its frozen Safari
        // compatibility token; keep it stable across resize to retain page state.
        config.setApplicationNameForUserAgent(Some(&NSString::from_str("Safari/605.1.15")));
    }
    config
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
    create_on_view(
        main_view,
        &app.config().identifier,
        denied_origins(app),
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
    let config = guest_configuration(identifier, mtm);
    let profile = unsafe { config.websiteDataStore() };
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
    let container: Retained<BrowserContainer> = unsafe {
        msg_send![mtm.alloc::<BrowserContainer>(), initWithFrame: view.frame()]
    };
    let container: Retained<NSView> = container.into_super();
    container.setHidden(true);
    container.addSubview(&view);
    let delegate = mtm.alloc::<BrowserDelegate>().set_ivars(DelegateState {
        capture: RefCell::new(None),
        view: Cell::new(&*view as &WKWebView as *const WKWebView),
        main_view: Cell::new(Retained::as_ptr(&main_view)),
        channel,
        persistent: unsafe { profile.isPersistent() },
        occlusions: RefCell::new(Vec::new()),
        backdrops: RefCell::new(Vec::new()),
        error: RefCell::new(None),
        error_url: RefCell::new(None),
        requested_url: RefCell::new(None),
        preview: RefCell::new(None),
        notice: RefCell::new(None),
        last: RefCell::new(None),
        denied_origins,
        closed: Cell::new(false),
        command_held: Cell::new(false),
        modifier_monitor: RefCell::new(None),
        document_id: Cell::new(0),
        picking: Cell::new(false),
        picker_busy: Cell::new(false),
        handler: RefCell::new(None),
    });
    let delegate: Retained<BrowserDelegate> = unsafe { msg_send![super(delegate), init] };
    let weak = objc2::rc::Weak::from_retained(&delegate);
    handler.attach(move |message, reply| match weak.load() {
        Some(delegate) => delegate.on_picker_message(message, reply),
        None => capture::reply_null(reply),
    });
    *delegate.ivars().handler.borrow_mut() = Some(handler);
    view.ivars().set(Retained::as_ptr(&delegate));
    let weak = objc2::rc::Weak::from_retained(&delegate);
    let modifier_events = block2::RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| {
        if let Some(delegate) = weak.load() {
            // Observe app-local modifier changes without consuming the event
            // or moving focus away from the guest page.
            delegate.update_command_hint(unsafe { event.as_ref() }.modifierFlags());
        }
        event.as_ptr()
    });
    *delegate.ivars().modifier_monitor.borrow_mut() = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(
            NSEventMask::FlagsChanged,
            &modifier_events,
        )
    };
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
    parent.addSubview(&container);
    delegate.emit();
    SESSIONS.with(|sessions| {
        sessions.borrow_mut().insert(
            id.clone(),
            Guest {
                container,
                view,
                main_view,
                delegate,
                has_pane_viewport: Cell::new(false),
            },
        );
    });
    if let Some(url) = initial_url {
        navigate(&id, &url)?;
    }
    Ok(())
}
pub fn update_view(id: &str, rect: BrowserRect, visible: bool) -> Result<(), String> {
    update_view_with_occlusions(id, rect, visible, &[], 1.)
}
pub fn update_view_with_occlusions(
    id: &str,
    rect: BrowserRect,
    visible: bool,
    occlusions: &[BrowserOcclusion],
    page_zoom: f64,
) -> Result<(), String> {
    if !page_zoom.is_finite() || page_zoom <= 0. || page_zoom > 1. {
        return Err("Invalid browser page zoom".into());
    }
    if occlusions.len() > 32
        || occlusions.iter().any(|clip| {
            [clip.x, clip.y, clip.width, clip.height, clip.radius]
                .iter()
                .any(|n| !n.is_finite())
                || clip.width < 0.
                || clip.height < 0.
                || clip.radius < 0.
                || clip.border.as_ref().is_some_and(|border| {
                    !border.width.is_finite()
                        || border.width < 0.
                        || border.width > 32.
                        || border.color.iter().any(|n| !n.is_finite() || *n < 0. || *n > 1.)
                })
                || clip.shadows.len() > 4
                || clip.shadows.iter().any(|shadow| {
                    !shadow.blur.is_finite() || shadow.blur < 0. || shadow.blur > 128.
                        || shadow.color.iter().any(|n| !n.is_finite() || *n < 0. || *n > 1.)
                })
                || clip
                    .color
                    .iter()
                    .any(|n| !n.is_finite() || *n < 0. || *n > 1.)
        })
    {
        return Err("Invalid browser occlusions".into());
    }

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
        guest
            .has_pane_viewport
            .set(rect.width > 0. && rect.height > 0.);
        let capture = guest.delegate.ivars().capture.borrow().clone();
        let previous_zoom = capture
            .as_ref()
            .map(|capture| capture.display_zoom.replace(page_zoom))
            .unwrap_or_else(|| unsafe { view.pageZoom() });
        let changed = guest.container.frame() != frame
            || guest.container.isHidden() == visible
            || previous_zoom != page_zoom;
        guest.container.setFrame(frame);
        round_bottom_corners(&guest.container, rect.bottom_corner_radius);
        if let Some(capture) = capture {
            capture.update_shield();
            if changed {
                capture.cancel("screenshot-cancelled: browser pane changed", false);
            }
        } else {
            view.setFrame(guest.container.bounds());
            if previous_zoom != page_zoom {
                unsafe { view.setPageZoom(page_zoom) };
            }
        }
        for backdrop in guest.delegate.ivars().backdrops.borrow_mut().drain(..) {
            backdrop.removeFromSuperlayer();
        }
        let (hit_regions, backdrops) = cut_out_overlays(view, &guest.container, rect, occlusions);
        *guest.delegate.ivars().occlusions.borrow_mut() = hit_regions;
        *guest.delegate.ivars().backdrops.borrow_mut() = backdrops;
        let show = visible && rect.width > 0. && rect.height > 0.;
        let modal = occlusions
            .iter()
            .any(|clip| clip.kind == BrowserOcclusionKind::Backdrop);
        if (!show || modal) && is_focused(view) {
            if let Some(window) = view.window() {
                window.makeFirstResponder(Some(main));
            }
        }
        guest.container.setHidden(!show);
        guest.delegate.emit();
        Ok(())
    })
}
/// Each mask subtracts one rounded overlay. Chaining masks also handles overlapping overlays.
fn cut_out_overlays(
    view: &WKWebView,
    container: &NSView,
    rect: BrowserRect,
    occlusions: &[BrowserOcclusion],
) -> (Vec<BrowserOcclusion>, Vec<Retained<CAShapeLayer>>) {
    let Some(layer) = container.layer() else {
        return (Vec::new(), Vec::new());
    };
    let bounds = CGRect::new(CGPoint::new(0., 0.), CGSize::new(rect.width, rect.height));
    let mut mask: Option<Retained<CAShapeLayer>> = None;
    let mut hit_regions = Vec::new();
    let mut backdrops = Vec::new();
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    for clip in occlusions {
        if clip.width <= 0. || clip.height <= 0. {
            continue;
        }
        let top = clip.y - rect.y;
        let left = clip.x - rect.x;
        let radius = clip.radius.min(clip.width / 2.).min(clip.height / 2.);
        if clip.interactive {
            hit_regions.push(BrowserOcclusion {
                x: left,
                y: if view.isFlipped() {
                    top
                } else {
                    rect.height - top - clip.height
                },
                width: clip.width,
                height: clip.height,
                radius,
                ..clip.clone()
            });
        }

        let hole = CGRect::new(
            CGPoint::new(
                left,
                if layer.contentsAreFlipped() {
                    top
                } else {
                    rect.height - top - clip.height
                },
            ),
            CGSize::new(clip.width, clip.height),
        );
        if clip.kind == BrowserOcclusionKind::Backdrop {
            // Keep the guest rendered under modal dimming, but send all input
            // in this region to the trusted modal/backdrop via hitTest.
            if clip.color[3] > 0. {
                let path = CGMutablePath::new();
                unsafe {
                    CGMutablePath::add_rounded_rect(
                        Some(&path),
                        std::ptr::null(),
                        hole,
                        radius,
                        radius,
                    );
                }
                let shade = CAShapeLayer::layer();
                shade.setFrame(bounds);
                shade.setPath(Some(&path));
                let [r, g, b, a] = clip.color;
                let color = CGColor::new_srgb(r, g, b, a);
                shade.setFillColor(Some(&color));
                shade.setZPosition(1_000_000.);
                layer.addSublayer(&shade);
                backdrops.push(shade);
            }
            if let Some(border) = clip
                .border
                .as_ref()
                .filter(|border| border.width > 0. && border.color[3] > 0.)
            {
                let width = border.width.min(clip.width).min(clip.height);
                let inset = width / 2.;
                let edge = CGRect::new(
                    CGPoint::new(hole.origin.x + inset, hole.origin.y + inset),
                    CGSize::new(hole.size.width - width, hole.size.height - width),
                );
                let path = CGMutablePath::new();
                unsafe {
                    CGMutablePath::add_rounded_rect(
                        Some(&path),
                        std::ptr::null(),
                        edge,
                        (radius - inset).max(0.),
                        (radius - inset).max(0.),
                    );
                }
                let stroke = CAShapeLayer::layer();
                stroke.setFrame(bounds);
                stroke.setPath(Some(&path));
                stroke.setFillColor(None);
                let [r, g, b, a] = border.color;
                let color = CGColor::new_srgb(r, g, b, a);
                stroke.setStrokeColor(Some(&color));
                stroke.setLineWidth(width);
                stroke.setZPosition(1_000_000.);
                layer.addSublayer(&stroke);
                backdrops.push(stroke);
            }
            continue;
        }
        // Use only a shadow path. A filled shape bleeds through the
        // antialiased edge of the container mask.
        for shadow in &clip.shadows {
            let path = CGMutablePath::new();
            unsafe {
                CGMutablePath::add_rounded_rect(Some(&path), std::ptr::null(), hole, radius, radius);
            }
            let shade = CAShapeLayer::layer();
            shade.setFrame(bounds);
            let [r, g, b, a] = shadow.color;
            let color = CGColor::new_srgb(r, g, b, 1.);
            shade.setShadowColor(Some(&color));
            shade.setShadowOpacity(a as f32);
            shade.setShadowRadius(shadow.blur / 2.);
            shade.setShadowOffset(CGSize::new(0., 0.));
            shade.setShadowPath(Some(&path));
            shade.setZPosition(1_000_000.);
            layer.addSublayer(&shade);
            backdrops.push(shade);
        }
        let path = CGMutablePath::new();
        unsafe {
            CGMutablePath::add_rect(Some(&path), std::ptr::null(), bounds);
            CGMutablePath::add_rounded_rect(Some(&path), std::ptr::null(), hole, radius, radius);
        }
        let next = CAShapeLayer::layer();
        next.setFrame(bounds);
        next.setPath(Some(&path));
        unsafe {
            next.setFillRule(kCAFillRuleEvenOdd);
        }
        // Masks are freshly allocated and only point at the previous owned mask.
        unsafe {
            next.setMask(mask.as_deref().map(|shape| &**shape));
        }
        mask = Some(next);
    }
    // Clearing the last cutout restores the same live page; no snapshot, resize or reload.
    unsafe {
        layer.setMask(mask.as_deref().map(|shape| &**shape));
    }
    CATransaction::commit();
    (hit_regions, backdrops)
}
/// The container owns presentation clipping; screenshots retain the unmasked page.
fn round_bottom_corners(view: &NSView, radius: f64) {
    view.setWantsLayer(true);
    let Some(layer) = view.layer() else { return };
    let bottom = if layer.contentsAreFlipped() {
        CACornerMask::LayerMinXMaxYCorner | CACornerMask::LayerMaxXMaxYCorner
    } else {
        CACornerMask::LayerMinXMinYCorner | CACornerMask::LayerMaxXMinYCorner
    };
    layer.setMaskedCorners(bottom);
    layer.setCornerRadius(radius);
    layer.setMasksToBounds(true);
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
pub fn screenshot(id: &str, capture_id: String, options: super::BrowserScreenshotOptions, done: Box<dyn FnOnce(Result<String, String>) + Send>) -> Result<(), String> {
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("unknown-view: browser tab was closed")?;
        screenshot::start(guest, capture_id, options, done)
    })
}
pub fn cancel_screenshot(id: &str, capture_id: &str) {
    SESSIONS.with(|sessions| {
        let capture = sessions.borrow().get(id).and_then(|guest| guest.delegate.ivars().capture.borrow().clone());
        if let Some(capture) = capture.filter(|capture| capture.id == capture_id) {
            capture.cancel("screenshot-cancelled: browser capture ended", false);
        }
    });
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
                    if !guest.container.isHidden() {
                        if let Some(capture) = guest.delegate.ivars().capture.borrow().as_ref() { capture.focus(); }
                        else if let Some(window) = guest.view.window() { window.makeFirstResponder(Some(&guest.view)); }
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
    run_in_capture_world(id, if on { SET_PICKING_ON } else { SET_PICKING_OFF })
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
/// What the picker would pick at viewport CSS px `(x, y)` of the guest's current document, as
/// its JSON (`null` when nothing is pickable there or the bridge is not loaded).
pub(super) fn element_at(
    id: &str,
    x: f64,
    y: f64,
    done: tokio::sync::oneshot::Sender<Result<String, String>>,
) -> Result<(), String> {
    if !x.is_finite() || !y.is_finite() {
        return Err("Point must be finite".into());
    }
    let mtm = MainThreadMarker::new().ok_or("Browser control requires the main thread")?;
    SESSIONS.with(|sessions| {
        let sessions = sessions.borrow();
        let guest = sessions.get(id).ok_or("Browser session is closed")?;
        let done = std::cell::RefCell::new(Some(done));
        let completed = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let Some(done) = done.borrow_mut().take() else {
                return;
            };
            let answer = if error.is_null() {
                Ok(unsafe { value.as_ref() }
                    .and_then(|value| value.downcast_ref::<NSString>())
                    .map_or_else(|| "null".to_string(), |value| value.to_string()))
            } else {
                Err("Element lookup failed".to_string())
            };
            let _ = done.send(answer);
        });
        let script = format!(
            "JSON.stringify(globalThis.__crystalWebCapture?.elementAt({x}, {y}) ?? null)"
        );
        unsafe {
            guest.view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&script),
                None,
                &capture::world(mtm),
                Some(&completed),
            );
        }
        Ok(())
    })
}
/// Drops the picked element in the guest's current document.
pub(super) fn clear_selection(id: &str) -> Result<(), String> {
    run_in_capture_world(id, "globalThis.__crystalWebCapture?.clearSelection()")
}
/// Empties the macOS general pasteboard. Called on the main thread, from the
/// picker message handler.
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
        assert_eq!(
            guest_shortcut("C", true),
            Some(GuestShortcut::TogglePicking)
        );
        assert_eq!(
            guest_shortcut("c", true),
            Some(GuestShortcut::TogglePicking)
        );
    }

    #[test]
    fn command_c_without_shift_stays_copy() {
        assert_eq!(guest_shortcut("c", false), None);
    }

    #[test]
    fn navigation_shortcuts_are_unchanged() {
        assert_eq!(
            guest_shortcut("l", false),
            Some(GuestShortcut::FocusAddress)
        );
        assert_eq!(guest_shortcut("w", false), Some(GuestShortcut::CloseTab));
        assert_eq!(guest_shortcut("W", true), None);
        assert_eq!(guest_shortcut("r", false), Some(GuestShortcut::Reload));
        assert_eq!(guest_shortcut("[", false), Some(GuestShortcut::Back));
        assert_eq!(guest_shortcut("]", false), Some(GuestShortcut::Forward));
        assert_eq!(guest_shortcut("x", true), None);
    }
}
