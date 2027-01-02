use std::{
    collections::HashMap,
    mem,
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    sync::{Arc, Mutex as StdMutex, OnceLock},
    time::{Duration, Instant},
};

use block2::RcBlock;
use objc2::{
    msg_send,
    rc::Retained,
    runtime::{AnyClass, Imp, MessageReceiver, NSObjectProtocol, Sel},
    sel, ClassType, MainThreadMarker,
};
use objc2_app_kit::{
    NSApplication, NSEvent, NSEventModifierFlags, NSEventType, NSScreen, NSView, NSWindow,
    NSWindowOcclusionState,
};
use objc2_core_graphics::{CGEvent, CGEventField, CGEventFlags, CGEventType, CGScrollEventUnit};
use objc2_foundation::{
    NSObjectNSDelayedPerforming, NSOperationQueue, NSPoint, NSProcessInfo, NSString,
};
use tauri::{
    async_runtime::{channel, Mutex as AsyncMutex, Receiver, Sender},
    Runtime, Webview,
};

use crate::{
    executor::{
        Clock, EventSink, NativeKeyEvent, NativeKeyPhase, NativePointerEvent, NativePointerPhase,
        SequenceExecutor,
    },
    protocol::{
        CoordinateSpace, InputCommand, InputError, InputErrorCode, Modifier, PerformSuccess,
        PhysicalKey, PointerButton, PointerPosition, PointerProgramRequest, PointerState,
        ReleaseSuccess, PROTOCOL_VERSION,
    },
};

type NativeExecutor<R> = SequenceExecutor<MonotonicClock, MacosEventSink<R>>;
const APPKIT_ACTIVATION_TIMEOUT: Duration = Duration::from_secs(2);
const APPKIT_ACTIVATION_POLL_INTERVAL: Duration = Duration::from_millis(10);
const APPKIT_EVENT_SETTLE_INTERVAL: Duration = Duration::from_millis(16);
const APPKIT_POINTER_GEOMETRY_TOLERANCE: f64 = 1e-6;
const APPKIT_MOUSE_DELIVERY_TIMEOUT: Duration = Duration::from_secs(2);
static PRESSED_MOUSE_BUTTONS_OVERRIDE_INSTALLATION: OnceLock<Result<(), String>> = OnceLock::new();
static PRESSED_MOUSE_BUTTONS_MASK: AtomicUsize = AtomicUsize::new(0);

type WheelObserver = dyn Fn(&NSEvent, [f32; 2]) + Send + Sync;
static WHEEL_OBSERVER: OnceLock<Box<WheelObserver>> = OnceLock::new();

/// Direct WKWebView delivery bypasses AppKit's local event monitors. The first
/// observer registered receives each synthetic wheel event on the main thread
/// with its position in CSS pixels from the top left of the webview.
pub fn observe_wheel(callback: impl Fn(&NSEvent, [f32; 2]) + Send + Sync + 'static) {
    WHEEL_OBSERVER.get_or_init(|| Box::new(callback));
}

type PressedMouseButtonsImplementation = extern "C-unwind" fn(&AnyClass, Sel) -> usize;

extern "C-unwind" fn pressed_mouse_buttons_override(_class: &AnyClass, _selector: Sel) -> usize {
    PRESSED_MOUSE_BUTTONS_MASK.load(Ordering::SeqCst)
}

fn set_pressed_mouse_buttons_override(mask: usize) -> Result<(), Box<InputError>> {
    let installation = PRESSED_MOUSE_BUTTONS_OVERRIDE_INSTALLATION.get_or_init(|| {
        let method = NSEvent::class()
            .class_method(sel!(pressedMouseButtons))
            .ok_or_else(|| {
                "Objective-C runtime did not expose +[NSEvent pressedMouseButtons]".to_owned()
            })?;
        let replacement = unsafe {
            mem::transmute::<PressedMouseButtonsImplementation, Imp>(pressed_mouse_buttons_override)
        };

        unsafe {
            method.set_implementation(replacement);
        }
        Ok(())
    });

    installation.as_ref().map_err(|reason| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "NSEvent pressedMouseButtons is unavailable",
            reason.clone(),
        ))
    })?;
    PRESSED_MOUSE_BUTTONS_MASK.store(mask, Ordering::SeqCst);
    Ok(())
}

pub(crate) struct ExecutorRegistry<R: Runtime> {
    executors: AsyncMutex<HashMap<String, Arc<NativeExecutor<R>>>>,
}

impl<R: Runtime> Default for ExecutorRegistry<R> {
    fn default() -> Self {
        Self {
            executors: AsyncMutex::new(HashMap::new()),
        }
    }
}

impl<R: Runtime> ExecutorRegistry<R> {
    async fn executor(&self, webview: &Webview<R>) -> Arc<NativeExecutor<R>> {
        let mut executors = self.executors.lock().await;
        executors
            .entry(webview.label().to_owned())
            .or_insert_with(|| {
                Arc::new(SequenceExecutor::new(
                    Arc::new(MonotonicClock::new()),
                    Arc::new(MacosEventSink::new(webview.clone())),
                ))
            })
            .clone()
    }

    pub(crate) async fn perform(
        &self,
        webview: &Webview<R>,
        request: PointerProgramRequest,
    ) -> Result<PerformSuccess, InputError> {
        self.executor(webview).await.perform(request).await
    }

    pub(crate) async fn begin_held(
        &self,
        webview: &Webview<R>,
        request: PointerProgramRequest,
    ) -> Result<PerformSuccess, InputError> {
        self.executor(webview).await.begin_held(request).await
    }

    pub(crate) async fn release_all(
        &self,
        webview: &Webview<R>,
    ) -> Result<ReleaseSuccess, InputError> {
        self.executor(webview).await.release_all().await
    }
}

struct MonotonicClock {
    origin: Instant,
}

impl MonotonicClock {
    fn new() -> Self {
        Self {
            origin: Instant::now(),
        }
    }
}

impl Clock for MonotonicClock {
    fn now(&self) -> Duration {
        self.origin.elapsed()
    }

    async fn wait_until(&self, deadline: Duration) {
        tokio::time::sleep(deadline.saturating_sub(self.now())).await;
    }
}

pub(crate) async fn wait_until_appkit_ready<R: Runtime>(
    webview: &Webview<R>,
) -> Result<(), InputError> {
    let started_at = Instant::now();
    loop {
        let (sender, mut receiver) = channel(1);
        webview
            .with_webview(move |platform_webview| {
                let result = request_appkit_activation(&platform_webview);
                let _ = sender.try_send(result);
            })
            .map_err(|error| {
                dispatch_error(
                    InputErrorCode::MissingWebview,
                    "checking WKWebView activation is unavailable",
                    error.to_string(),
                )
            })?;
        let state = receiver
            .recv()
            .await
            .ok_or_else(|| {
                dispatch_error(
                    InputErrorCode::NativeDispatchFailed,
                    "AppKit activation check did not complete",
                    "AppKit main-thread completion channel closed".to_owned(),
                )
            })?
            .map_err(|error| *error)?;
        if state.ready(crate::background_input()) {
            return Ok(());
        }
        if started_at.elapsed() >= APPKIT_ACTIVATION_TIMEOUT {
            return Err(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "AppKit activation timed out",
                format!(
                    "applicationActive={}; windowKey={}; windowVisible={}",
                    state.application_active, state.window_key, state.window_visible
                ),
            ));
        }
        tokio::time::sleep(APPKIT_ACTIVATION_POLL_INTERVAL).await;
    }
}

type PointerDispatchResult = Result<String, Box<InputError>>;

// One queued event owns one permit. Dropping its wait cancels an operation that
// has not begun, so a timed-out callback cannot dispatch into a later program.
struct QueuedMouseDispatch(Arc<AtomicBool>);

impl QueuedMouseDispatch {
    fn new() -> Self {
        Self(Arc::new(AtomicBool::new(true)))
    }

    fn claim(permit: &AtomicBool) -> bool {
        permit.swap(false, Ordering::SeqCst)
    }
}

impl Drop for QueuedMouseDispatch {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

async fn wait_for_mouse_dispatch(
    mut receiver: Receiver<PointerDispatchResult>,
    _lease: QueuedMouseDispatch,
    timeout: Duration,
) -> Result<String, InputError> {
    tokio::time::timeout(timeout, receiver.recv())
        .await
        .map_err(|_| {
            dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "WKWebView mouse delivery timed out",
                "pending mouse-event processing did not acknowledge completion".to_owned(),
            )
        })?
        .ok_or_else(|| {
            dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "native pointer dispatch did not complete",
                "AppKit main-thread completion channel closed".to_owned(),
            )
        })?
        .map_err(|error| *error)
}

struct MacosEventSink<R: Runtime> {
    webview: Webview<R>,
    responder_target: StdMutex<ResponderTargetSelection>,
    diagnostics: StdMutex<Vec<String>>,
}

impl<R: Runtime> MacosEventSink<R> {
    fn new(webview: Webview<R>) -> Self {
        Self {
            webview,
            responder_target: StdMutex::new(ResponderTargetSelection::default()),
            diagnostics: StdMutex::new(Vec::new()),
        }
    }
}

impl<R: Runtime> EventSink for MacosEventSink<R> {
    async fn modifiers_changed(
        &self,
        changed: Modifier,
        pressed: Vec<Modifier>,
    ) -> Result<(), InputError> {
        let flags = modifier_flags(&pressed);
        let key_code = match changed {
            Modifier::Shift => 56,
            Modifier::Control => 59,
            Modifier::Alt => 58,
            Modifier::Meta => 55,
        };
        let (sender, mut receiver) = channel(1);
        self.webview.with_webview(move |platform| {
            // SAFETY: with_webview runs on the main thread with an attached
            // WKWebView. Route flags only to this responder, even if inactive.
            let view = unsafe { &*platform.inner().cast::<NSView>() };
            let window = unsafe { &*platform.ns_window().cast::<NSWindow>() };
            let empty = NSString::from_str("");
            let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                NSEventType::FlagsChanged, NSPoint {x: 0.0, y: 0.0}, flags, event_timestamp(),
                window.windowNumber(), None, &empty, &empty, false, key_code,
            );
            if let Some(event) = event {
                view.flagsChanged(&event);
                let _ = sender.try_send(());
            }
        }).map_err(|error| dispatch_error(InputErrorCode::MissingWebview,"modifier target is unavailable",error.to_string()))?;
        receiver.recv().await.ok_or_else(|| {
            dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "AppKit failed to deliver modifier flags",
                format!("modifier={changed:?}"),
            )
        })
    }

    async fn emit(&self, event: NativePointerEvent) -> Result<(), InputError> {
        wait_until_appkit_ready(&self.webview).await?;
        let responder_position = self
            .responder_target
            .lock()
            .map_err(|error| {
                dispatch_error(
                    InputErrorCode::NativeDispatchFailed,
                    "native responder selection is unavailable",
                    error.to_string(),
                )
            })?
            .position_for(&event);
        let mouse_delivery = !matches!(event.phase, NativePointerPhase::Scroll { .. });
        let lease = mouse_delivery.then(QueuedMouseDispatch::new);
        let permit = lease.as_ref().map(|lease| Arc::clone(&lease.0));
        let (sender, mut receiver) = channel(1);
        self.webview
            .with_webview(move |platform_webview| {
                if let Err(error) = dispatch_event(
                    &platform_webview,
                    &event,
                    &responder_position,
                    permit,
                    sender.clone(),
                ) {
                    let _ = sender.try_send(Err(error));
                }
            })
            .map_err(|error| {
                dispatch_error(
                    InputErrorCode::MissingWebview,
                    "invoking WKWebView is unavailable",
                    error.to_string(),
                )
            })?;

        let diagnostic = if let Some(lease) = lease {
            wait_for_mouse_dispatch(receiver, lease, APPKIT_MOUSE_DELIVERY_TIMEOUT).await?
        } else {
            receiver
                .recv()
                .await
                .ok_or_else(|| {
                    dispatch_error(
                        InputErrorCode::NativeDispatchFailed,
                        "native pointer dispatch did not complete",
                        "AppKit main-thread completion channel closed".to_owned(),
                    )
                })?
                .map_err(|error| *error)?
        };
        self.diagnostics
            .lock()
            .map_err(|error| {
                dispatch_error(
                    InputErrorCode::NativeDispatchFailed,
                    "native dispatch diagnostics are unavailable",
                    error.to_string(),
                )
            })?
            .push(diagnostic);
        // Mouse completion acknowledges WebKit processing before the next
        // event changes the pressed-button mask. This SPI does not fence wheel
        // events; keep their existing dispatch contract until independently fixed.
        if !mouse_delivery {
            tokio::time::sleep(APPKIT_EVENT_SETTLE_INTERVAL).await;
        }
        Ok(())
    }

    async fn emit_key(&self, event: NativeKeyEvent) -> Result<(), InputError> {
        wait_until_appkit_ready(&self.webview).await?;
        let (sender, mut receiver) = channel(1);
        self.webview
            .with_webview(move |platform_webview| {
                let result = dispatch_key_event(&platform_webview, &event);
                let _ = sender.try_send(result);
            })
            .map_err(|error| {
                dispatch_error(
                    InputErrorCode::MissingWebview,
                    "invoking WKWebView is unavailable",
                    error.to_string(),
                )
            })?;

        let dispatched = receiver.recv().await.ok_or_else(|| {
            dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "native key dispatch did not complete",
                "AppKit main-thread completion channel closed".to_owned(),
            )
        })?;
        let diagnostic = dispatched.map_err(|error| *error)?;
        self.diagnostics
            .lock()
            .map_err(|error| {
                dispatch_error(
                    InputErrorCode::NativeDispatchFailed,
                    "native dispatch diagnostics are unavailable",
                    error.to_string(),
                )
            })?
            .push(diagnostic);
        tokio::time::sleep(APPKIT_EVENT_SETTLE_INTERVAL).await;
        Ok(())
    }

    fn reset_diagnostics(&self) {
        if let Ok(mut diagnostics) = self.diagnostics.lock() {
            diagnostics.clear();
        }
    }

    fn take_diagnostics(&self) -> Vec<String> {
        self.diagnostics
            .lock()
            .map(|mut diagnostics| std::mem::take(&mut *diagnostics))
            .unwrap_or_default()
    }
}

#[derive(Debug, Default)]
struct ResponderTargetSelection {
    mouse_down_position: Option<PointerPosition>,
}

impl ResponderTargetSelection {
    fn position_for(&mut self, event: &NativePointerEvent) -> PointerPosition {
        match event.phase {
            NativePointerPhase::Down => self
                .mouse_down_position
                .get_or_insert_with(|| event.position.clone())
                .clone(),
            NativePointerPhase::Drag => self
                .mouse_down_position
                .clone()
                .unwrap_or_else(|| event.position.clone()),
            NativePointerPhase::Up => {
                let selected = self
                    .mouse_down_position
                    .clone()
                    .unwrap_or_else(|| event.position.clone());
                if event.pressed_buttons.is_empty() {
                    self.mouse_down_position = None;
                }
                selected
            }
            NativePointerPhase::Move | NativePointerPhase::Scroll { .. } => event.position.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct ViewBounds {
    origin_x: f64,
    origin_y: f64,
    width: f64,
    height: f64,
    safe_top: f64,
    safe_right: f64,
    safe_bottom: f64,
    safe_left: f64,
    flipped: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct ViewPoint {
    x: f64,
    y: f64,
}

fn viewport_to_view_point(
    bounds: &ViewBounds,
    position: &PointerPosition,
) -> Result<ViewPoint, Box<InputError>> {
    let x = position.x as f64;
    let y = position.y as f64;
    if x >= bounds.width || y >= bounds.height {
        return Err(Box::new(dispatch_error(
            InputErrorCode::ViewportOutOfBounds,
            "viewport target is outside the live WKWebView bounds",
            format!(
                "target=({}, {}); webviewBounds=({}, {}); safeInsets=({}, {}, {}, {})",
                position.x,
                position.y,
                bounds.width,
                bounds.height,
                bounds.safe_top,
                bounds.safe_right,
                bounds.safe_bottom,
                bounds.safe_left,
            ),
        )));
    }

    Ok(ViewPoint {
        x: bounds.origin_x + x,
        y: bounds.origin_y + if bounds.flipped { y } else { bounds.height - y },
    })
}

fn screen_to_appkit_screen_point(main_screen_top: f64, position: &PointerPosition) -> ViewPoint {
    ViewPoint {
        x: position.x as f64,
        y: main_screen_top - position.y as f64,
    }
}

fn view_content_contains(bounds: &ViewBounds, point: &ViewPoint) -> bool {
    let min_x = bounds.origin_x;
    let max_x = bounds.origin_x + bounds.width;
    let min_y = bounds.origin_y;
    let max_y = bounds.origin_y + bounds.height;
    point.x >= min_x && point.x < max_x && point.y >= min_y && point.y < max_y
}

fn event_points(
    coordinate_space: CoordinateSpace,
    position: &PointerPosition,
    bounds: &ViewBounds,
    webview: &NSView,
    window: &NSWindow,
    main_screen_top: Option<f64>,
) -> Result<(ViewPoint, NSPoint), Box<InputError>> {
    match coordinate_space {
        CoordinateSpace::ViewportCssPixels => {
            let local = viewport_to_view_point(bounds, position)?;
            let window_point = webview.convertPoint_toView(
                NSPoint {
                    x: local.x,
                    y: local.y,
                },
                None,
            );
            Ok((local, window_point))
        }
        CoordinateSpace::ScreenPoints => {
            let screen_top = main_screen_top.expect("screen coordinates require a live screen");
            let appkit_screen = screen_to_appkit_screen_point(screen_top, position);
            let window_point = window.convertPointFromScreen(NSPoint {
                x: appkit_screen.x,
                y: appkit_screen.y,
            });
            let local_point = webview.convertPoint_fromView(window_point, None);
            let local = ViewPoint {
                x: local_point.x,
                y: local_point.y,
            };
            if !view_content_contains(bounds, &local) {
                return Err(Box::new(dispatch_error(
                    InputErrorCode::ViewportOutOfBounds,
                    "screen target is outside the live WKWebView bounds",
                    format!(
                        "target=({}, {}); appkitScreen=({:.3}, {:.3}); viewPoint=({:.3}, {:.3}); webviewBounds=({:.3}, {:.3}, {:.3}, {:.3}); safeInsets=({:.3}, {:.3}, {:.3}, {:.3})",
                        position.x,
                        position.y,
                        appkit_screen.x,
                        appkit_screen.y,
                        local.x,
                        local.y,
                        bounds.origin_x,
                        bounds.origin_y,
                        bounds.width,
                        bounds.height,
                        bounds.safe_top,
                        bounds.safe_right,
                        bounds.safe_bottom,
                        bounds.safe_left,
                    ),
                )));
            }
            Ok((local, window_point))
        }
    }
}

/// Orders the window in behind every other window. Tauri has no API for
/// this: `show()` always raises the window and makes it key.
pub(crate) fn order_back<R: Runtime>(window: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    let ns_window = window.ns_window()?;
    let Some(_main_thread) = MainThreadMarker::new() else {
        return Err(tauri::Error::Io(std::io::Error::other(
            "a window can only be ordered on the main thread",
        )));
    };
    // SAFETY: `ns_window` is the live NSWindow that Tauri owns for `window`,
    // which the borrow keeps alive for this call, and the marker above proves
    // this runs on the main thread, the only thread AppKit allows to order a
    // window.
    let ns_window = unsafe { &*ns_window.cast::<NSWindow>() };
    ns_window.orderBack(None);
    Ok(())
}

fn event_type(
    event: &NativePointerEvent,
    background: bool,
) -> Result<NSEventType, Box<InputError>> {
    match event.phase {
        // WebKit drops MouseMoved for an inactive window, including through
        // _simulateMouseMove:. Its drag route still forwards movement. The
        // empty pressed-button override yields a trusted DOM pointermove
        // (button -1, buttons 0), without a preceding press or a real cursor warp.
        NativePointerPhase::Move if background && event.pressed_buttons.is_empty() => {
            Ok(NSEventType::LeftMouseDragged)
        }
        NativePointerPhase::Move => Ok(NSEventType::MouseMoved),
        NativePointerPhase::Scroll { .. } => Ok(NSEventType::ScrollWheel),
        NativePointerPhase::Drag => match event.pressed_buttons.last() {
            Some(PointerButton::Primary) => Ok(NSEventType::LeftMouseDragged),
            Some(PointerButton::Secondary) => Ok(NSEventType::RightMouseDragged),
            Some(PointerButton::Auxiliary) => Ok(NSEventType::OtherMouseDragged),
            None => Err(Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "native drag requires a pressed pointer button",
                "drag event carried no pressedButtons".to_owned(),
            ))),
        },
        NativePointerPhase::Down => match event.button {
            Some(PointerButton::Primary) => Ok(NSEventType::LeftMouseDown),
            Some(PointerButton::Secondary) => Ok(NSEventType::RightMouseDown),
            Some(PointerButton::Auxiliary) => Ok(NSEventType::OtherMouseDown),
            None => Err(missing_event_button("down")),
        },
        NativePointerPhase::Up => match event.button {
            Some(PointerButton::Primary) => Ok(NSEventType::LeftMouseUp),
            Some(PointerButton::Secondary) => Ok(NSEventType::RightMouseUp),
            Some(PointerButton::Auxiliary) => Ok(NSEventType::OtherMouseUp),
            None => Err(missing_event_button("up")),
        },
    }
}

fn webview_responder_selector(native_type: NSEventType) -> Option<Sel> {
    match native_type {
        NSEventType::MouseMoved => Some(sel!(mouseMoved:)),
        NSEventType::ScrollWheel => Some(sel!(scrollWheel:)),
        NSEventType::LeftMouseDragged => Some(sel!(mouseDragged:)),
        NSEventType::RightMouseDragged => Some(sel!(rightMouseDragged:)),
        NSEventType::OtherMouseDragged => Some(sel!(otherMouseDragged:)),
        NSEventType::LeftMouseDown => Some(sel!(mouseDown:)),
        NSEventType::RightMouseDown => Some(sel!(rightMouseDown:)),
        NSEventType::OtherMouseDown => Some(sel!(otherMouseDown:)),
        NSEventType::LeftMouseUp => Some(sel!(mouseUp:)),
        NSEventType::RightMouseUp => Some(sel!(rightMouseUp:)),
        NSEventType::OtherMouseUp => Some(sel!(otherMouseUp:)),
        _ => None,
    }
}

/// WKWebView no longer implements `-mouseMoved:`: button-less moves reach it
/// only through its tracking area, which a synthetic event never drives. Its
/// `-_simulateMouseMove:` test hook forwards to the same handler instead.
fn delivery_selector(native_type: NSEventType, simulate_move_available: bool) -> Option<Sel> {
    if native_type == NSEventType::MouseMoved && simulate_move_available {
        return Some(sel!(_simulateMouseMove:));
    }
    webview_responder_selector(native_type)
}

fn pressed_mouse_buttons_mask(pressed_buttons: &[PointerButton]) -> usize {
    pressed_buttons.iter().fold(0, |mask, button| {
        mask | match button {
            PointerButton::Primary => 1,
            PointerButton::Secondary => 2,
            PointerButton::Auxiliary => 4,
        }
    })
}

fn missing_event_button(phase: &str) -> Box<InputError> {
    Box::new(dispatch_error(
        InputErrorCode::NativeDispatchFailed,
        "native button event is incomplete",
        format!("{phase} event carried no button"),
    ))
}

fn event_timestamp() -> f64 {
    NSProcessInfo::processInfo().systemUptime()
}

fn needs_appkit_activation(
    application_active: bool,
    window_key: bool,
    window_visible: bool,
) -> bool {
    !application_active || !window_key || !window_visible
}

#[allow(
    deprecated,
    reason = "the E2E-only plugin must take focus from the WDIO runner; cooperative activate() was live-verified to remain inactive"
)]
fn ensure_appkit_activation(application: &NSApplication, window: &NSWindow) -> bool {
    if crate::background_input() {
        // AppKit may order the window out when switching activation policy.
        if !window.isVisible() {
            window.orderBack(None);
        }
        return false;
    }
    let requested = needs_appkit_activation(
        application.isActive(),
        window.isKeyWindow(),
        window
            .occlusionState()
            .contains(NSWindowOcclusionState::Visible),
    );
    if requested {
        window.makeKeyAndOrderFront(None);
        application.activateIgnoringOtherApps(true);
    }
    requested
}

#[derive(Debug, Clone, Copy)]
struct AppkitFocusState {
    application_active: bool,
    window_key: bool,
    window_visible: bool,
    ordered_in: bool,
}

impl AppkitFocusState {
    fn ready(self, background: bool) -> bool {
        if background {
            // A covered window still accepts the test's own AppKit events.
            return self.ordered_in;
        }
        !needs_appkit_activation(
            self.application_active,
            self.window_key,
            self.window_visible,
        )
    }
}

fn request_appkit_activation(
    platform_webview: &tauri::webview::PlatformWebview,
) -> Result<AppkitFocusState, Box<InputError>> {
    let main_thread = MainThreadMarker::new().ok_or_else(|| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "AppKit activation is not on the main thread",
            "Webview::with_webview did not execute on AppKit main thread".to_owned(),
        ))
    })?;
    let window = unsafe { &*platform_webview.ns_window().cast::<NSWindow>() };
    let application = NSApplication::sharedApplication(main_thread);
    ensure_appkit_activation(&application, window);
    Ok(AppkitFocusState {
        ordered_in: window.isVisible(),
        application_active: application.isActive(),
        window_key: window.isKeyWindow(),
        window_visible: window
            .occlusionState()
            .contains(NSWindowOcclusionState::Visible),
    })
}

fn modifier_flags(modifiers: &[Modifier]) -> NSEventModifierFlags {
    modifiers
        .iter()
        .fold(NSEventModifierFlags::empty(), |flags, modifier| {
            flags
                | match modifier {
                    Modifier::Shift => NSEventModifierFlags::Shift,
                    Modifier::Control => NSEventModifierFlags::Control,
                    Modifier::Alt => NSEventModifierFlags::Option,
                    Modifier::Meta => NSEventModifierFlags::Command,
                }
        })
}

fn cg_modifier_flags(modifiers: &[Modifier]) -> CGEventFlags {
    modifiers
        .iter()
        .fold(CGEventFlags::empty(), |flags, modifier| {
            flags
                | match modifier {
                    Modifier::Shift => CGEventFlags::MaskShift,
                    Modifier::Control => CGEventFlags::MaskControl,
                    Modifier::Alt => CGEventFlags::MaskAlternate,
                    Modifier::Meta => CGEventFlags::MaskCommand,
                }
        })
}

/// Keep the owned window/location metadata from the AppKit template while
/// using Core Graphics' pixel-scroll payload. DOM wheel deltas have the
/// opposite sign from AppKit scrolling deltas.
fn apply_scroll_to_backing_event(
    backing: &CGEvent,
    delta_x: i32,
    delta_y: i32,
) -> Result<(), Box<InputError>> {
    let scroll =
        CGEvent::new_scroll_wheel_event2(None, CGScrollEventUnit::Pixel, 2, -delta_y, -delta_x, 0)
            .ok_or_else(|| {
                Box::new(dispatch_error(
                    InputErrorCode::NativeDispatchFailed,
                    "Core Graphics refused to construct a scroll event",
                    "CGEventCreateScrollWheelEvent2 returned nil".to_owned(),
                ))
            })?;
    CGEvent::set_type(Some(backing), CGEventType::ScrollWheel);
    for field in [
        CGEventField::ScrollWheelEventIsContinuous,
        CGEventField::ScrollWheelEventDeltaAxis1,
        CGEventField::ScrollWheelEventDeltaAxis2,
        CGEventField::ScrollWheelEventDeltaAxis3,
        CGEventField::ScrollWheelEventPointDeltaAxis1,
        CGEventField::ScrollWheelEventPointDeltaAxis2,
        CGEventField::ScrollWheelEventPointDeltaAxis3,
    ] {
        CGEvent::set_integer_value_field(
            Some(backing),
            field,
            CGEvent::integer_value_field(Some(&scroll), field),
        );
    }
    for field in [
        CGEventField::ScrollWheelEventFixedPtDeltaAxis1,
        CGEventField::ScrollWheelEventFixedPtDeltaAxis2,
        CGEventField::ScrollWheelEventFixedPtDeltaAxis3,
    ] {
        CGEvent::set_double_value_field(
            Some(backing),
            field,
            CGEvent::double_value_field(Some(&scroll), field),
        );
    }
    Ok(())
}

fn dispatch_event(
    platform_webview: &tauri::webview::PlatformWebview,
    event: &NativePointerEvent,
    responder_position: &PointerPosition,
    permit: Option<Arc<AtomicBool>>,
    sender: Sender<PointerDispatchResult>,
) -> Result<(), Box<InputError>> {
    let main_thread = MainThreadMarker::new().ok_or_else(|| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "AppKit dispatch is not on the main thread",
            "Webview::with_webview did not execute on AppKit main thread".to_owned(),
        ))
    })?;

    // Tauri documents `inner()` as the invoking WKWebView handle. WKWebView is
    // an NSView subclass, which is the surface needed for live bounds and
    // coordinate conversion.
    let webview = unsafe { &*platform_webview.inner().cast::<NSView>() };
    let window = unsafe { &*platform_webview.ns_window().cast::<NSWindow>() };
    let application = NSApplication::sharedApplication(main_thread);
    let activation_requested = ensure_appkit_activation(&application, window);
    let bounds = webview.bounds();
    let safe_area = webview.safeAreaInsets();
    let view_bounds = ViewBounds {
        origin_x: bounds.origin.x,
        origin_y: bounds.origin.y,
        width: bounds.size.width,
        height: bounds.size.height,
        safe_top: safe_area.top,
        safe_right: safe_area.right,
        safe_bottom: safe_area.bottom,
        safe_left: safe_area.left,
        flipped: webview.isFlipped(),
    };
    let main_screen_top = if event.coordinate_space == CoordinateSpace::ScreenPoints {
        let screen = NSScreen::mainScreen(main_thread).ok_or_else(|| {
            Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "AppKit main screen is unavailable",
                "NSScreen.mainScreen returned nil".to_owned(),
            ))
        })?;
        let frame = screen.frame();
        Some(frame.origin.y + frame.size.height)
    } else {
        None
    };
    let (local, window_point) = event_points(
        event.coordinate_space,
        &event.position,
        &view_bounds,
        webview,
        window,
        main_screen_top,
    )?;
    let (responder_local, _) = event_points(
        event.coordinate_space,
        responder_position,
        &view_bounds,
        webview,
        window,
        main_screen_top,
    )?;
    let native_type = event_type(event, crate::background_input())?;
    let click_count = isize::from(matches!(
        event.phase,
        NativePointerPhase::Down | NativePointerPhase::Up
    ));
    let pressure = if matches!(
        event.phase,
        NativePointerPhase::Down | NativePointerPhase::Drag
    ) {
        1.0
    } else {
        0.0
    };
    let timestamp = event_timestamp();
    let modifiers = modifier_flags(&event.pressed_modifiers);
    let native_event =
        NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            if matches!(event.phase, NativePointerPhase::Scroll { .. }) { NSEventType::MouseMoved } else { native_type },
            window_point,
            modifiers,
            timestamp,
            window.windowNumber(),
            None,
            0,
            click_count,
            pressure,
        )
        .ok_or_else(|| {
            Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "AppKit refused to construct a pointer event",
                format!("nativeType={:?}; window={}", native_type, window.windowNumber()),
            ))
        })?;
    // Observe both native representations before synchronizing CG modifiers.
    // Logical request geometry alone cannot prove the event WebKit receives.
    let pre_event_point = native_event.locationInWindow();
    let pre_event_delta = (native_event.deltaX(), native_event.deltaY());
    let pre_event_window = native_event.windowNumber();
    let cg_event = native_event.CGEvent().ok_or_else(|| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "AppKit pointer event has no Core Graphics backing event",
            format!(
                "nativeType={native_type:?}; window={}",
                window.windowNumber()
            ),
        ))
    })?;
    let cg_point = CGEvent::location(Some(&cg_event));
    let cg_unflipped_point = CGEvent::unflipped_location(Some(&cg_event));
    let cg_delta = (
        CGEvent::integer_value_field(Some(&cg_event), CGEventField::MouseEventDeltaX),
        CGEvent::integer_value_field(Some(&cg_event), CGEventField::MouseEventDeltaY),
    );
    if let NativePointerPhase::Scroll { delta_x, delta_y } = event.phase {
        apply_scroll_to_backing_event(&cg_event, delta_x, delta_y)?;
    }
    let cg_modifiers = cg_modifier_flags(&event.pressed_modifiers);
    CGEvent::set_flags(Some(&cg_event), cg_modifiers);
    // Keep the original exact-point NSEvent. The CG reconstruction path was
    // observed to change X before WebKit dispatch. Its native
    // modifiers were already supplied by the factory above; the backing flags
    // can be synchronized without replacing the original object.
    let post_event_point = native_event.locationInWindow();
    let post_event_delta = (native_event.deltaX(), native_event.deltaY());
    let post_event_window = native_event.windowNumber();
    let original_after_flags_modifiers = native_event.modifierFlags();
    if post_event_window != window.windowNumber()
        || !post_event_point.x.is_finite()
        || !post_event_point.y.is_finite()
        || (post_event_point.x - window_point.x).abs() > APPKIT_POINTER_GEOMETRY_TOLERANCE
        || (post_event_point.y - window_point.y).abs() > APPKIT_POINTER_GEOMETRY_TOLERANCE
    {
        return Err(Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "Original pointer geometry differs after CG flag synchronization",
            format!(
                "nativeType={native_type:?}; expectedWindow={}; originalWindow={post_event_window}; expectedWindowPoint={window_point:?}; preWindowPoint={pre_event_point:?}; originalAfterFlagsWindowPoint={post_event_point:?}; cgLocation={cg_point:?}; originalAfterFlagsModifierFlags={}; cgModifierFlags={}",
                window.windowNumber(),
                original_after_flags_modifiers.0,
                CGEvent::flags(Some(&cg_event)).0,
            ),
        )));
    }
    let post_event_view_point = webview.convertPoint_fromView(post_event_point, None);
    // Keep out-of-bounds values intact so native and physical points outside
    // the WebView stay observable.
    let css_point = |point: NSPoint| {
        let x = point.x - view_bounds.origin_x;
        let y = point.y - view_bounds.origin_y;
        (
            x,
            if view_bounds.flipped {
                y
            } else {
                view_bounds.height - y
            },
        )
    };
    let post_event_css = css_point(post_event_view_point);

    // Wheel construction depends on CG scroll fields; mouse events preserve the
    // original exact-point object proven above, avoiding the reconstruction shift.
    let native_event = if matches!(event.phase, NativePointerPhase::Scroll { .. }) {
        NSEvent::eventWithCGEvent(&cg_event).ok_or_else(|| {
            Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "AppKit refused the synchronized wheel event",
                format!(
                    "nativeType={native_type:?}; window={}",
                    window.windowNumber()
                ),
            ))
        })?
    } else {
        native_event
    };

    let responder = webview
        .hitTest(NSPoint {
            x: responder_local.x,
            y: responder_local.y,
        })
        .ok_or_else(|| {
            Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "WKWebView hit-test did not resolve an NSResponder",
                format!(
                    "phase={:?}; responderTarget=({}, {})",
                    event.phase, responder_position.x, responder_position.y
                ),
            ))
        })?;
    let first_responder_set = window.makeFirstResponder(Some(webview));
    let pressed_buttons_mask = pressed_mouse_buttons_mask(&event.pressed_buttons);
    let simulate_move_available = webview.respondsToSelector(sel!(_simulateMouseMove:));
    let selector = delivery_selector(native_type, simulate_move_available).ok_or_else(|| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "AppKit pointer event has no WKWebView responder selector",
            format!("nativeType={native_type:?}"),
        ))
    })?;
    let expected_screen_point = window.convertPointToScreen(window_point);
    let physical_screen_point = NSEvent::mouseLocation();
    let physical_window_point = window.convertPointFromScreen(physical_screen_point);
    let physical_view_point = webview.convertPoint_fromView(physical_window_point, None);
    let physical_css = css_point(physical_view_point);
    let window_frame = window.frame();
    let webview_frame = webview.frame();
    let selector_name = selector.name().to_string_lossy();
    let delivery = if permit.is_some() {
        "webview-responder-main-queue-mouse-completion"
    } else {
        "webview-responder-run-loop"
    };
    let mut diagnostic = format!(
        "delivery={delivery} phase={:?} eventType={:?} timestamp={timestamp:.6} systemUptime={:.6} activationRequested={activation_requested} activationPolicy={:?} appActive={} windowNumber={} eventWindowNumber={} windowCanBecomeKey={} windowKey={} windowMain={} firstResponderSet={first_responder_set} pressedButtonsMask={pressed_buttons_mask} modifierFlags={} cgModifierFlags={} coordinateSpace={:?} mainScreenTop={:?} webviewBounds=({:.3},{:.3},{:.3},{:.3}) safeAreaInsets=({:.3},{:.3},{:.3},{:.3}) input=({},{}) viewPoint=({:.3},{:.3}) windowPoint=({:.3},{:.3}) hitTestResponder={} responderTarget=({},{}) eventRefAvailable={} cgEventAvailable={}",
        event.phase,
        native_type,
        event_timestamp(),
        application.activationPolicy(),
        application.isActive(),
        window.windowNumber(),
        native_event.windowNumber(),
        window.canBecomeKeyWindow(),
        window.isKeyWindow(),
        window.isMainWindow(),
        modifiers.0,
        CGEvent::flags(Some(&cg_event)).0,
        event.coordinate_space,
        main_screen_top,
        view_bounds.origin_x,
        view_bounds.origin_y,
        view_bounds.width,
        view_bounds.height,
        view_bounds.safe_top,
        view_bounds.safe_right,
        view_bounds.safe_bottom,
        view_bounds.safe_left,
        event.position.x,
        event.position.y,
        local.x,
        local.y,
        window_point.x,
        window_point.y,
        responder.class(),
        responder_position.x,
        responder_position.y,
        !native_event.eventRef().is_null(),
        native_event.CGEvent().is_some(),
    );
    diagnostic.push_str(&format!(
        " programId={:?} tickIndex={:?} actionIndex={:?} dispatchPhase={:?} selector={selector_name} preNSEventWindowPoint={pre_event_point:?} preNSEventDelta={pre_event_delta:?} preNSEventWindowNumber={pre_event_window} cgLocation={cg_point:?} cgUnflippedLocation={cg_unflipped_point:?} cgDelta={cg_delta:?} postNSEventWindowPoint={post_event_point:?} postNSEventDelta={post_event_delta:?} postNSEventWindowNumber={post_event_window} originalAfterFlagsWindowPoint={post_event_point:?} originalAfterFlagsModifierFlags={} postWebviewPoint={post_event_view_point:?} postViewportCss={post_event_css:?} expectedAppkitScreenPoint={expected_screen_point:?} physicalAppkitScreenPoint={physical_screen_point:?} physicalWindowPoint={physical_window_point:?} physicalWebviewPoint={physical_view_point:?} physicalViewportCss={physical_css:?} windowFrame={window_frame:?} webviewFrame={webview_frame:?} webviewFlipped={}",
        event.program_id,
        event.tick_index,
        event.action_index,
        event.dispatch_phase,
        original_after_flags_modifiers.0,
        view_bounds.flipped,
    ));
    if let Some(permit) = permit {
        let completed_selector = sel!(_doAfterProcessingAllPendingMouseEvents:);
        if !webview.respondsToSelector(completed_selector) {
            return Err(Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "WKWebView mouse completion is unavailable",
                "_doAfterProcessingAllPendingMouseEvents: is not supported".to_owned(),
            )));
        }
        // The queued block must retain the view and event until delivery. Its
        // completion block owns only the channel and diagnostic, avoiding a
        // view -> pending callback -> view retain cycle.
        let target = unsafe { Retained::retain(webview as *const NSView as *mut NSView) }
            .ok_or_else(|| {
                Box::new(dispatch_error(
                    InputErrorCode::MissingWebview,
                    "WKWebView mouse target is unavailable",
                    "the invoking WKWebView could not be retained".to_owned(),
                ))
            })?;
        let operation = RcBlock::new(move || {
            if !QueuedMouseDispatch::claim(&permit) {
                return;
            }
            if target.window().is_none() {
                let _ = sender.try_send(Err(Box::new(dispatch_error(
                    InputErrorCode::MissingWebview,
                    "WKWebView mouse target was closed",
                    "the queued WKWebView is no longer attached to its window".to_owned(),
                ))));
                return;
            }
            if let Err(error) = set_pressed_mouse_buttons_override(pressed_buttons_mask) {
                let _ = sender.try_send(Err(error));
                return;
            }
            let completed = RcBlock::new({
                let sender = sender.clone();
                let diagnostic = diagnostic.clone();
                move || {
                    let _ = sender.try_send(Ok(diagnostic.clone()));
                }
            });
            // Both calls run in this one main-queue operation. WebKit's fence
            // returns immediately for an empty mouse queue, so registering it
            // before a still-delayed responder call would falsely acknowledge
            // delivery. This is the ordering used by WebKitTestRunner.
            unsafe {
                (&*target).send_message::<_, ()>(selector, (&*native_event,));
                let _: () =
                    msg_send![&*target, _doAfterProcessingAllPendingMouseEvents: &*completed];
            }
        });
        // This is specifically the main queue: all captured AppKit objects are
        // accessed there, and Foundation retains the block until it executes.
        unsafe {
            NSOperationQueue::mainQueue().addOperationWithBlock(&operation);
        }
    } else {
        // Wheel events use a distinct WebKit queue. Preserve their current route
        // rather than treating the mouse-only completion as wheel acknowledgement.
        set_pressed_mouse_buttons_override(pressed_buttons_mask)?;
        if let Some(observer) = WHEEL_OBSERVER.get() {
            let point = webview.convertPoint_fromView(native_event.locationInWindow(), None);
            let (x, y) = css_point(point);
            observer(&native_event, [x as f32, y as f32]);
        }
        unsafe {
            webview.performSelector_withObject_afterDelay(selector, Some(&native_event), 0.0);
        }
        let _ = sender.try_send(Ok(diagnostic));
    }
    Ok(())
}

// The foreground Edit menu consumes these key equivalents and sends the
// corresponding action to WebKit. An inactive app has no menu key handling.
fn clipboard_action(key: PhysicalKey, modifiers: &[Modifier]) -> Option<Sel> {
    if modifiers != [Modifier::Meta] {
        return None;
    }
    match key {
        PhysicalKey::C => Some(sel!(copy:)),
        PhysicalKey::V => Some(sel!(paste:)),
        PhysicalKey::X => Some(sel!(cut:)),
        _ => None,
    }
}

fn dispatch_key_event(
    platform_webview: &tauri::webview::PlatformWebview,
    event: &NativeKeyEvent,
) -> Result<String, Box<InputError>> {
    let main_thread = MainThreadMarker::new().ok_or_else(|| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "AppKit key dispatch is not on the main thread",
            "Webview::with_webview did not execute on AppKit main thread".to_owned(),
        ))
    })?;
    let webview = unsafe { &*platform_webview.inner().cast::<NSView>() };
    let window = unsafe { &*platform_webview.ns_window().cast::<NSWindow>() };
    let application = NSApplication::sharedApplication(main_thread);
    let activation_requested = ensure_appkit_activation(&application, window);
    let native_type = match event.phase {
        NativeKeyPhase::Down => NSEventType::KeyDown,
        NativeKeyPhase::Up => NSEventType::KeyUp,
    };
    let (characters, key_code) = match event.key {
        PhysicalKey::Escape => ("\u{1b}", 53),
        PhysicalKey::Tab => ("\t", 48),
        PhysicalKey::C => ("c", 8),
        PhysicalKey::V => ("v", 9),
        PhysicalKey::X => ("x", 7),
        PhysicalKey::Z => ("z", 6),
    };
    let characters = NSString::from_str(characters);
    let modifiers = modifier_flags(&event.pressed_modifiers);
    let timestamp = event_timestamp();
    let native_event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
        native_type,
        NSPoint { x: 0.0, y: 0.0 },
        modifiers,
        timestamp,
        window.windowNumber(),
        None,
        &characters,
        &characters,
        false,
        key_code,
    )
    .ok_or_else(|| {
        Box::new(dispatch_error(
            InputErrorCode::NativeDispatchFailed,
            "AppKit refused to construct a key event",
            format!("nativeType={native_type:?}; key={:?}", event.key),
        ))
    })?;
    let first_responder_set = window.makeFirstResponder(Some(webview));
    let pressed_buttons_mask = pressed_mouse_buttons_mask(&event.pressed_buttons);
    set_pressed_mouse_buttons_override(pressed_buttons_mask)?;
    // NSApplication routes keys to its key window, which a background run
    // deliberately lacks. NSWindow still dispatches to WebKit's responder
    // through AppKit, without ever sending keys to the user's active app.
    let background = crate::background_input();
    let action = clipboard_action(event.key, &event.pressed_modifiers)
        .filter(|_| background && event.phase == NativeKeyPhase::Down);
    let delivery = if let Some(action) = action {
        // SAFETY: the three AppKit edit actions take a single nullable sender.
        // Target only our webview, never the system's current key window.
        if !unsafe { webview.tryToPerform_with(action, None) } {
            return Err(Box::new(dispatch_error(
                InputErrorCode::NativeDispatchFailed,
                "WKWebView rejected the clipboard action",
                format!("key={:?}", event.key),
            )));
        }
        "webview-edit-action"
    } else {
        let (receiver, delivery): (&objc2_foundation::NSObject, _) = if background {
            (window, "window-key-event-run-loop")
        } else {
            (&application, "application-key-event-run-loop")
        };
        unsafe {
            receiver.performSelector_withObject_afterDelay(
                sel!(sendEvent:),
                Some(&native_event),
                0.0,
            );
        }
        delivery
    };
    Ok(format!(
        "delivery={delivery} phase={:?} eventType={:?} key={:?} keyCode={key_code} timestamp={timestamp:.6} activationRequested={activation_requested} appActive={} windowNumber={} windowKey={} firstResponderSet={first_responder_set} pressedButtonsMask={pressed_buttons_mask} modifierFlags={}",
        event.phase,
        native_type,
        event.key,
        application.isActive(),
        window.windowNumber(),
        window.isKeyWindow(),
        modifiers.0,
    ))
}

fn dispatch_error(code: InputErrorCode, message: &str, platform_reason: String) -> InputError {
    InputError {
        status: "error",
        protocol_version: PROTOCOL_VERSION,
        command: InputCommand::Perform,
        code,
        message: message.to_owned(),
        program_id: None,
        tick_index: None,
        action_index: None,
        platform_reason: Some(platform_reason),
        executed_event_count: 0,
        elapsed_duration_ms: 0,
        final_pointer_state: PointerState::cleared(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        executor::NativeDispatchPhase,
        protocol::{PointerButton, PointerPosition},
    };

    fn pointer_event(
        phase: NativePointerPhase,
        position: PointerPosition,
        pressed_buttons: Vec<PointerButton>,
    ) -> NativePointerEvent {
        NativePointerEvent {
            program_id: Some("candidate-2-selection".to_owned()),
            tick_index: Some(0),
            action_index: Some(0),
            dispatch_phase: NativeDispatchPhase::Program,
            coordinate_space: CoordinateSpace::ViewportCssPixels,
            phase,
            position,
            button: None,
            pressed_buttons,
            pressed_modifiers: vec![],
        }
    }

    #[test]
    fn mouse_dispatch_waits_for_processing_callback() {
        use std::{future::Future, task::Poll};
        tauri::async_runtime::block_on(async {
            let lease = QueuedMouseDispatch::new();
            let permit = Arc::clone(&lease.0);
            let (sender, receiver) = channel(1);
            let mut waiting = Box::pin(wait_for_mouse_dispatch(
                receiver,
                lease,
                Duration::from_secs(1),
            ));
            std::future::poll_fn(|cx| {
                assert!(matches!(waiting.as_mut().poll(cx), Poll::Pending));
                Poll::Ready(())
            })
            .await;
            // The main-queue operation starts, but processing has not completed.
            assert!(QueuedMouseDispatch::claim(&permit));
            std::future::poll_fn(|cx| {
                assert!(matches!(waiting.as_mut().poll(cx), Poll::Pending));
                Poll::Ready(())
            })
            .await;
            sender
                .try_send(Ok("processed native mouse event".to_owned()))
                .unwrap();
            assert_eq!(waiting.await.unwrap(), "processed native mouse event");
        });
    }

    #[test]
    fn mouse_timeout_cancels_queued_work_and_rejects_late_completion() {
        tauri::async_runtime::block_on(async {
            let lease = QueuedMouseDispatch::new();
            let permit = Arc::clone(&lease.0);
            let (sender, receiver) = channel(1);
            let error = wait_for_mouse_dispatch(receiver, lease, Duration::ZERO)
                .await
                .unwrap_err();
            assert_eq!(error.code, InputErrorCode::NativeDispatchFailed);
            assert_eq!(error.message, "WKWebView mouse delivery timed out");
            assert!(
                !QueuedMouseDispatch::claim(&permit),
                "timed-out queued event must never dispatch"
            );
            assert!(sender.try_send(Ok("late".to_owned())).is_err());
            let next = QueuedMouseDispatch::new();
            assert!(
                QueuedMouseDispatch::claim(&next.0),
                "old cancellation cannot cancel a later event"
            );
        });
    }

    #[test]
    fn dropping_mouse_wait_cancels_its_queued_dispatch() {
        use std::{future::Future, task::Poll};
        tauri::async_runtime::block_on(async {
            let lease = QueuedMouseDispatch::new();
            let permit = Arc::clone(&lease.0);
            let (_sender, receiver) = channel(1);
            let mut waiting = Box::pin(wait_for_mouse_dispatch(
                receiver,
                lease,
                Duration::from_secs(1),
            ));
            std::future::poll_fn(|cx| {
                assert!(matches!(waiting.as_mut().poll(cx), Poll::Pending));
                Poll::Ready(())
            })
            .await;
            drop(waiting);
            assert!(!QueuedMouseDispatch::claim(&permit));
        });
    }

    #[test]
    fn closed_mouse_callback_channel_fails_and_cancels_queued_work() {
        tauri::async_runtime::block_on(async {
            let lease = QueuedMouseDispatch::new();
            let permit = Arc::clone(&lease.0);
            let (sender, receiver) = channel(1);
            drop(sender);
            let error = wait_for_mouse_dispatch(receiver, lease, Duration::from_secs(1))
                .await
                .unwrap_err();
            assert_eq!(error.code, InputErrorCode::NativeDispatchFailed);
            assert_eq!(error.message, "native pointer dispatch did not complete");
            assert!(!QueuedMouseDispatch::claim(&permit));
        });
    }

    #[test]
    fn pixel_scroll_keeps_appkit_origin_window_and_modifier_flags() {
        let template = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            NSEventType::MouseMoved, NSPoint { x: 31.0, y: 47.0 }, NSEventModifierFlags::Control, event_timestamp(), 42, None, 0, 0, 0.0,
        ).unwrap();
        let backing = template.CGEvent().unwrap();
        apply_scroll_to_backing_event(&backing, 60, -80).unwrap();
        CGEvent::set_flags(Some(&backing), CGEventFlags::MaskControl);
        let scroll = NSEvent::eventWithCGEvent(&backing).unwrap();
        assert_eq!(scroll.r#type(), NSEventType::ScrollWheel);
        assert_eq!(scroll.windowNumber(), template.windowNumber());
        assert_eq!(scroll.locationInWindow(), template.locationInWindow());
        assert!(scroll.hasPreciseScrollingDeltas());
        assert_eq!(scroll.scrollingDeltaX(), -60.0);
        assert_eq!(scroll.scrollingDeltaY(), 80.0);
        assert_eq!(scroll.modifierFlags(), NSEventModifierFlags::Control);
        assert_eq!(
            webview_responder_selector(scroll.r#type()),
            Some(sel!(scrollWheel:))
        );
    }

    #[test]
    fn precise_scroll_preserves_both_advertised_signed_bounds() {
        for delta in [i32::MAX, -i32::MAX] {
            let template = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                NSEventType::MouseMoved, NSPoint { x: 31.0, y: 47.0 }, NSEventModifierFlags::empty(), event_timestamp(), 42, None, 0, 0, 0.0,
            ).unwrap();
            let backing = template.CGEvent().unwrap();
            apply_scroll_to_backing_event(&backing, delta, -delta).unwrap();
            let scroll = NSEvent::eventWithCGEvent(&backing).unwrap();
            assert!(scroll.hasPreciseScrollingDeltas());
            assert_eq!(scroll.scrollingDeltaX(), -delta as f64);
            assert_eq!(scroll.scrollingDeltaY(), delta as f64);
        }
    }

    #[test]
    fn maps_protocol_modifier_state_to_exact_appkit_flags() {
        assert_eq!(
            modifier_flags(&[
                Modifier::Shift,
                Modifier::Control,
                Modifier::Alt,
                Modifier::Meta,
            ]),
            NSEventModifierFlags::Shift
                | NSEventModifierFlags::Control
                | NSEventModifierFlags::Option
                | NSEventModifierFlags::Command
        );
        assert_eq!(modifier_flags(&[]), NSEventModifierFlags::empty());
        assert_eq!(
            cg_modifier_flags(&[
                Modifier::Shift,
                Modifier::Control,
                Modifier::Alt,
                Modifier::Meta,
            ]),
            CGEventFlags::MaskShift
                | CGEventFlags::MaskControl
                | CGEventFlags::MaskAlternate
                | CGEventFlags::MaskCommand
        );
        assert_eq!(cg_modifier_flags(&[]), CGEventFlags::empty());
    }

    #[test]
    fn background_hover_uses_the_movement_route_without_a_pressed_button() {
        let event = pointer_event(
            NativePointerPhase::Move,
            PointerPosition { x: 8, y: 9 },
            vec![],
        );
        assert_eq!(event_type(&event, false).unwrap(), NSEventType::MouseMoved);
        assert_eq!(
            event_type(&event, true).unwrap(),
            NSEventType::LeftMouseDragged
        );
        assert_eq!(pressed_mouse_buttons_mask(&event.pressed_buttons), 0);
    }

    #[test]
    fn delivers_button_less_moves_through_the_webview_simulation_hook() {
        assert_eq!(
            delivery_selector(NSEventType::MouseMoved, true),
            Some(sel!(_simulateMouseMove:))
        );
        assert_eq!(
            delivery_selector(NSEventType::MouseMoved, false),
            Some(sel!(mouseMoved:))
        );
        assert_eq!(
            delivery_selector(NSEventType::LeftMouseDragged, true),
            Some(sel!(mouseDragged:))
        );
    }

    #[test]
    fn maps_native_pointer_events_to_the_matching_webview_responder_selectors() {
        assert_eq!(
            webview_responder_selector(NSEventType::MouseMoved),
            Some(sel!(mouseMoved:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::LeftMouseDragged),
            Some(sel!(mouseDragged:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::RightMouseDragged),
            Some(sel!(rightMouseDragged:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::OtherMouseDragged),
            Some(sel!(otherMouseDragged:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::LeftMouseDown),
            Some(sel!(mouseDown:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::RightMouseDown),
            Some(sel!(rightMouseDown:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::OtherMouseDown),
            Some(sel!(otherMouseDown:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::LeftMouseUp),
            Some(sel!(mouseUp:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::RightMouseUp),
            Some(sel!(rightMouseUp:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::OtherMouseUp),
            Some(sel!(otherMouseUp:))
        );
        assert_eq!(
            webview_responder_selector(NSEventType::KeyDown),
            None,
            "non-pointer AppKit events must never be sent through the pointer responder path"
        );
    }

    #[test]
    fn viewport_coordinates_are_css_points_from_the_live_top_left() {
        let bounds = ViewBounds {
            origin_x: 12.0,
            origin_y: 24.0,
            width: 800.0,
            height: 600.0,
            safe_top: 0.0,
            safe_right: 0.0,
            safe_bottom: 0.0,
            safe_left: 0.0,
            flipped: false,
        };

        assert_eq!(
            viewport_to_view_point(&bounds, &PointerPosition { x: 125, y: 75 }).unwrap(),
            ViewPoint { x: 137.0, y: 549.0 }
        );
    }

    #[test]
    fn flipped_webview_coordinates_keep_the_top_left_y_direction() {
        let bounds = ViewBounds {
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1200.0,
            height: 800.0,
            safe_top: 0.0,
            safe_right: 0.0,
            safe_bottom: 0.0,
            safe_left: 0.0,
            flipped: true,
        };

        assert_eq!(
            viewport_to_view_point(&bounds, &PointerPosition { x: 300, y: 200 }).unwrap(),
            ViewPoint { x: 300.0, y: 200.0 }
        );
    }

    #[test]
    fn viewport_conversion_rejects_points_outside_the_live_bounds() {
        let bounds = ViewBounds {
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1200.0,
            height: 800.0,
            safe_top: 0.0,
            safe_right: 0.0,
            safe_bottom: 0.0,
            safe_left: 0.0,
            flipped: false,
        };

        assert!(viewport_to_view_point(&bounds, &PointerPosition { x: 1200, y: 799 }).is_err());
        assert!(viewport_to_view_point(&bounds, &PointerPosition { x: 1199, y: 800 }).is_err());
    }

    #[test]
    fn viewport_coordinates_span_the_full_webview_despite_safe_area_insets() {
        let bounds = ViewBounds {
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1200.0,
            height: 800.0,
            safe_top: 32.0,
            safe_right: 0.0,
            safe_bottom: 0.0,
            safe_left: 10.0,
            flipped: true,
        };

        assert_eq!(
            viewport_to_view_point(&bounds, &PointerPosition { x: 0, y: 0 }).unwrap(),
            ViewPoint { x: 0.0, y: 0.0 }
        );
        assert_eq!(
            viewport_to_view_point(&bounds, &PointerPosition { x: 1199, y: 799 }).unwrap(),
            ViewPoint {
                x: 1199.0,
                y: 799.0
            }
        );
        assert!(viewport_to_view_point(&bounds, &PointerPosition { x: 1200, y: 799 }).is_err());
        assert!(viewport_to_view_point(&bounds, &PointerPosition { x: 1199, y: 800 }).is_err());
    }

    #[test]
    fn screen_points_flip_the_global_y_axis_at_the_live_main_screen_top() {
        assert_eq!(
            screen_to_appkit_screen_point(900.0, &PointerPosition { x: 730, y: 330 }),
            ViewPoint { x: 730.0, y: 570.0 }
        );
    }

    #[test]
    fn content_bounds_accept_a_point_from_a_nonzero_window_origin() {
        let bounds = ViewBounds {
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1200.0,
            height: 800.0,
            safe_top: 32.0,
            safe_right: 0.0,
            safe_bottom: 0.0,
            safe_left: 0.0,
            flipped: false,
        };

        // A screen point (730, 330) in a window whose live content starts at
        // (120, 80) resolves to the same local point as viewport (610, 250).
        assert!(view_content_contains(
            &bounds,
            &ViewPoint { x: 610.0, y: 282.0 }
        ));
        assert!(view_content_contains(
            &bounds,
            &ViewPoint { x: 610.0, y: 799.0 }
        ));
        assert!(!view_content_contains(
            &bounds,
            &ViewPoint {
                x: 1210.0,
                y: 282.0
            }
        ));
    }

    #[test]
    fn appkit_event_timestamp_uses_the_system_uptime_domain() {
        let timestamp = event_timestamp();

        assert!(
            timestamp > 1.0,
            "AppKit event timestamps are seconds since system startup, got {timestamp}"
        );
    }

    #[test]
    fn only_plain_command_clipboard_shortcuts_use_the_edit_menu_action() {
        for (key, action) in [
            (PhysicalKey::C, sel!(copy:)),
            (PhysicalKey::V, sel!(paste:)),
            (PhysicalKey::X, sel!(cut:)),
        ] {
            assert_eq!(clipboard_action(key, &[Modifier::Meta]), Some(action));
            assert_eq!(clipboard_action(key, &[]), None);
            assert_eq!(
                clipboard_action(key, &[Modifier::Meta, Modifier::Shift]),
                None
            );
        }
        assert_eq!(clipboard_action(PhysicalKey::Z, &[Modifier::Meta]), None);
    }

    #[test]
    fn covered_window_can_receive_background_input_without_activation() {
        let state = AppkitFocusState {
            application_active: false,
            window_key: false,
            window_visible: false,
            ordered_in: true,
        };
        assert!(state.ready(true));
        assert!(!state.ready(false));
        assert!(!AppkitFocusState {
            ordered_in: false,
            ..state
        }
        .ready(true));
    }

    #[test]
    fn appkit_activation_policy_requires_an_active_key_and_visible_window() {
        assert!(needs_appkit_activation(false, false, false));
        assert!(needs_appkit_activation(true, false, true));
        assert!(needs_appkit_activation(false, true, true));
        assert!(needs_appkit_activation(true, true, false));
        assert!(!needs_appkit_activation(true, true, true));
    }

    #[test]
    fn appkit_pressed_mouse_button_mask_matches_dom_buttons() {
        assert_eq!(pressed_mouse_buttons_mask(&[]), 0);
        assert_eq!(pressed_mouse_buttons_mask(&[PointerButton::Primary]), 1);
        assert_eq!(pressed_mouse_buttons_mask(&[PointerButton::Secondary]), 2);
        assert_eq!(pressed_mouse_buttons_mask(&[PointerButton::Auxiliary]), 4);
        assert_eq!(
            pressed_mouse_buttons_mask(&[
                PointerButton::Primary,
                PointerButton::Secondary,
                PointerButton::Auxiliary,
            ]),
            7
        );
    }

    #[test]
    fn responder_selection_keeps_the_mouse_down_target_until_release() {
        let down_position = PointerPosition { x: 200, y: 150 };
        let drag_position = PointerPosition { x: 500, y: 450 };
        let mut selection = ResponderTargetSelection::default();

        assert_eq!(
            selection.position_for(&pointer_event(
                NativePointerPhase::Down,
                down_position.clone(),
                vec![PointerButton::Primary],
            )),
            down_position
        );
        assert_eq!(
            selection.position_for(&pointer_event(
                NativePointerPhase::Drag,
                drag_position.clone(),
                vec![PointerButton::Primary],
            )),
            down_position
        );
        assert_eq!(
            selection.position_for(&pointer_event(
                NativePointerPhase::Up,
                drag_position.clone(),
                Vec::new(),
            )),
            down_position
        );
        assert_eq!(
            selection.position_for(&pointer_event(
                NativePointerPhase::Move,
                drag_position.clone(),
                Vec::new(),
            )),
            drag_position
        );
    }
}
