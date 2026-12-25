//! The browser a reader opens beside a page: main-thread-owned WKWebView guests
//! laid over the editor's own webview. No IPC, app schemes or injected scripts.
use super::profile::{allowed_url, denied_origins, guest_configuration};
use super::{BrowserEvent, BrowserOcclusion, BrowserOcclusionKind, BrowserRect, BrowserState};
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, ProtocolObject},
    sel, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSEvent, NSEventModifierFlags, NSMenu, NSView, NSWindowDidBecomeKeyNotification,
    NSWindowDidResignKeyNotification, NSWindowDidUpdateNotification,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{CGColor, CGMutablePath};
use objc2_foundation::{
    NSDictionary, NSError, NSKeyValueObservingOptions, NSNotification, NSNotificationCenter,
    NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSString, NSURLRequest, NSURL,
};
use objc2_quartz_core::{kCAFillRuleEvenOdd, CAShapeLayer, CATransaction};
use objc2_web_kit::*;
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::c_void,
};
use tauri::{ipc::Channel, Manager};

const KEYS: [&str; 5] = ["URL", "title", "loading", "canGoBack", "canGoForward"];
thread_local! {
    static SESSIONS: RefCell<HashMap<String, Guest>> = RefCell::new(HashMap::new());
}
struct DelegateState {
    view: Cell<*const WKWebView>, // non-owning; cleared before the owner releases view
    main_view: Cell<*const WKWebView>, // retained by Guest; cleared before owner teardown
    channel: Channel<BrowserEvent>,
    persistent: bool,
    occlusions: RefCell<Vec<BrowserOcclusion>>,
    backdrops: RefCell<Vec<Retained<CAShapeLayer>>>,
    error: RefCell<Option<String>>,
    error_url: RefCell<Option<String>>,
    requested_url: RefCell<Option<String>>,
    notice: RefCell<Option<String>>,
    last: RefCell<Option<BrowserState>>,
    denied_origins: Vec<url::Origin>,
    closed: Cell<bool>,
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
            if self.ivars().last.borrow().as_ref().is_none_or(|state| state.focused != is_focused(view)) {
                self.emit();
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
                let valid = requested.as_deref().is_some_and(|url| allowed_url(url, &self.ivars().denied_origins) || (subframe && matches!(url, "about:blank" | "about:srcdoc")));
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
        fn committed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) { self.emit(); }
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
    /// Hands the keyboard back to the editor, then tells it what was pressed.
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
            self.deny("The editor could not receive keyboard focus.");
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
                    .map(|url| url.to_string()),
                title: view
                    .title()
                    .map(|title| title.to_string())
                    .unwrap_or_default(),
                loading: view.isLoading(),
                can_go_back: view.canGoBack(),
                can_go_forward: view.canGoForward(),
                error: self.ivars().error.borrow().clone(),
                error_url: self.ivars().error_url.borrow().clone(),
                notice: self.ivars().notice.borrow().clone(),
                focused: is_focused(view),
                profile_persistent: self.ivars().persistent,
            }
        };
        if self.ivars().last.borrow().as_ref() != Some(&state) {
            *self.ivars().last.borrow_mut() = Some(state.clone());
            let _ = self.ivars().channel.send(BrowserEvent::State { state });
        }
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
/// A ⌘ key equivalent the guest answers itself while it holds keyboard focus.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GuestShortcut {
    FocusAddress,
    NewTab,
    CloseTab,
    Reload,
    Back,
    Forward,
}
/// Maps the key a ⌘ press produced (`charactersIgnoringModifiers`, which keeps
/// Shift's case) to the guest's own shortcut.
fn guest_shortcut(key: &str, shift: bool) -> Option<GuestShortcut> {
    match key.to_ascii_lowercase().as_str() {
        "t" if !shift => Some(GuestShortcut::NewTab),
        // The editor's tab, not the window: the window menu would otherwise
        // take ⌘W while the page holds focus.
        "w" if !shift => Some(GuestShortcut::CloseTab),
        "l" => Some(GuestShortcut::FocusAddress),
        "r" => Some(GuestShortcut::Reload),
        "[" => Some(GuestShortcut::Back),
        "]" => Some(GuestShortcut::Forward),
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
                    // `clamp` panics on a clip narrower than its own corners.
                    let x = local.x.min(clip.x + clip.width - clip.radius).max(clip.x + clip.radius);
                    let y = local.y.min(clip.y + clip.height - clip.radius).max(clip.y + clip.radius);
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
                        GuestShortcut::FocusAddress => { if let Some(delegate) = self.ivars().get().as_ref() { delegate.focus_chrome(BrowserEvent::FocusAddress); } },
                        GuestShortcut::Reload => { self.reload(); },
                        GuestShortcut::Back => { self.goBack(); },
                        GuestShortcut::Forward => { self.goForward(); },
                    } }
                    return objc2::runtime::Bool::YES;
                }
            }
            unsafe { msg_send![super(self), performKeyEquivalent: event] }
        }
        // WebKit's native context menu can start Save Image/Download directly,
        // bypassing navigation policy, which keeps file transfers unavailable.
        #[unsafe(method_id(menuForEvent:))]
        fn menu_for_event(&self, _event: &NSEvent) -> Option<Retained<NSMenu>> { None }
    }
);
// Cutouts pass input through to trusted chrome.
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
}
impl Drop for Guest {
    fn drop(&mut self) {
        self.view.ivars().set(std::ptr::null());
        self.delegate.ivars().closed.set(true);
        self.delegate.ivars().view.set(std::ptr::null());
        self.delegate.ivars().main_view.set(std::ptr::null());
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
            self.view.setNavigationDelegate(None);
            self.view.setUIDelegate(None);
            self.view.stopLoading();
            self.view.removeFromSuperview();
            self.container.removeFromSuperview();
        }
    }
}
pub fn create(
    app: &tauri::AppHandle,
    id: String,
    initial_url: Option<String>,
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
        id,
        initial_url,
        channel,
    )
}

fn create_on_view(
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
    let view = mtm
        .alloc::<BrowserView>()
        .set_ivars(Cell::new(std::ptr::null()));
    let view: Retained<BrowserView> = unsafe {
        msg_send![super(view), initWithFrame: CGRect::new(CGPoint::new(0.,0.), CGSize::new(1.,1.)), configuration: &*config]
    };
    let container: Retained<BrowserContainer> =
        unsafe { msg_send![mtm.alloc::<BrowserContainer>(), initWithFrame: view.frame()] };
    let container: Retained<NSView> = container.into_super();
    container.setHidden(true);
    // `cut_out_overlays` masks the container's layer.
    container.setWantsLayer(true);
    container.addSubview(&view);
    let delegate = mtm.alloc::<BrowserDelegate>().set_ivars(DelegateState {
        view: Cell::new(&*view as &WKWebView as *const WKWebView),
        main_view: Cell::new(Retained::as_ptr(&main_view)),
        channel,
        persistent: unsafe { profile.isPersistent() },
        occlusions: RefCell::new(Vec::new()),
        backdrops: RefCell::new(Vec::new()),
        error: RefCell::new(None),
        error_url: RefCell::new(None),
        requested_url: RefCell::new(None),
        notice: RefCell::new(None),
        last: RefCell::new(None),
        denied_origins,
        closed: Cell::new(false),
    });
    let delegate: Retained<BrowserDelegate> = unsafe { msg_send![super(delegate), init] };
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
            },
        );
    });
    if let Some(url) = initial_url {
        navigate(&id, &url)?;
    }
    Ok(())
}
pub fn update_view(
    id: &str,
    rect: BrowserRect,
    visible: bool,
    occlusions: &[BrowserOcclusion],
) -> Result<(), String> {
    if occlusions.len() > 32
        || occlusions.iter().any(|clip| {
            [clip.x, clip.y, clip.width, clip.height, clip.radius]
                .iter()
                .any(|n| !n.is_finite())
                || clip.width < 0.
                || clip.height < 0.
                || clip.radius < 0.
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
        || rect
            .bottom_corners
            .iter()
            .any(|radius| !radius.is_finite() || *radius < 0.)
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
        guest.container.setFrame(frame);
        view.setFrame(guest.container.bounds());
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
/// The page's own outline, its bottom corners rounded as the container's are.
fn outline(rect: BrowserRect, bounds: CGRect, flipped: bool) -> Option<Retained<CAShapeLayer>> {
    let [left, right] = rect
        .bottom_corners
        .map(|radius| radius.min(rect.width / 2.).min(rect.height));
    if left <= 0. && right <= 0. {
        return None;
    }
    let (top, bottom) = if flipped {
        (0., rect.height)
    } else {
        (rect.height, 0.)
    };
    let none = std::ptr::null();
    let path = CGMutablePath::new();
    let line = Some(&*path);
    unsafe {
        CGMutablePath::move_to_point(line, none, 0., top);
        CGMutablePath::add_line_to_point(line, none, rect.width, top);
        CGMutablePath::add_arc_to_point(line, none, rect.width, bottom, 0., bottom, right);
        CGMutablePath::add_arc_to_point(line, none, 0., bottom, 0., top, left);
    }
    CGMutablePath::close_subpath(line);
    let shape = CAShapeLayer::layer();
    shape.setFrame(bounds);
    shape.setPath(Some(&path));
    Some(shape)
}
/// The outline, then a mask for each overlay that subtracts its rounded box.
/// Chaining masks also handles overlapping overlays.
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
    let mut hit_regions = Vec::new();
    let mut backdrops = Vec::new();
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    let mut mask = outline(rect, bounds, layer.contentsAreFlipped());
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
                ..*clip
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
            continue;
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
                    guest.view.reload();
                }
                "stop" => guest.view.stopLoading(),
                "focus" => {
                    if !guest.container.isHidden() {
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
pub fn shutdown() {
    SESSIONS.with(|sessions| sessions.borrow_mut().clear());
}

#[cfg(test)]
mod tests {
    use super::{guest_shortcut, GuestShortcut};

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
