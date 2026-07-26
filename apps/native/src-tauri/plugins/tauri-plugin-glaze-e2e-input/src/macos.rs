use std::{
    collections::HashMap,
    mem,
    sync::atomic::{AtomicUsize, Ordering},
    sync::{Arc, Mutex as StdMutex, OnceLock},
    time::{Duration, Instant},
};

use objc2::{
    msg_send,
    runtime::{AnyClass, Imp, NSObjectProtocol, Sel},
    sel, ClassType, MainThreadMarker,
};
use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType, NSView, NSWindow};
use objc2_foundation::{NSPoint, NSProcessInfo};
use tauri::{
    async_runtime::{channel, Mutex as AsyncMutex},
    Runtime, Webview,
};

use crate::{
    executor::{Clock, EventSink, NativePointerEvent, NativePointerPhase, SequenceExecutor},
    protocol::{
        InputCommand, InputError, InputErrorCode, PerformSuccess, PointerButton, PointerPosition,
        PointerProgramRequest, PointerState, ReleaseSuccess, PROTOCOL_VERSION,
    },
};

type NativeExecutor<R> = SequenceExecutor<MonotonicClock, MacosEventSink<R>>;
const APPKIT_ACTIVATION_TIMEOUT: Duration = Duration::from_secs(2);
const APPKIT_ACTIVATION_POLL_INTERVAL: Duration = Duration::from_millis(10);
const APPKIT_EVENT_SETTLE_INTERVAL: Duration = Duration::from_millis(16);
static PRESSED_MOUSE_BUTTONS_OVERRIDE_INSTALLATION: OnceLock<Result<(), String>> = OnceLock::new();
static PRESSED_MOUSE_BUTTONS_MASK: AtomicUsize = AtomicUsize::new(0);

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

    async fn wait_until_appkit_ready(&self) -> Result<(), InputError> {
        let started_at = Instant::now();
        loop {
            let (sender, mut receiver) = channel(1);
            self.webview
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
            if state.application_active && state.window_key {
                return Ok(());
            }
            if started_at.elapsed() >= APPKIT_ACTIVATION_TIMEOUT {
                return Err(dispatch_error(
                    InputErrorCode::NativeDispatchFailed,
                    "AppKit activation timed out",
                    format!(
                        "applicationActive={}; windowKey={}",
                        state.application_active, state.window_key
                    ),
                ));
            }
            tokio::time::sleep(APPKIT_ACTIVATION_POLL_INTERVAL).await;
        }
    }
}

impl<R: Runtime> EventSink for MacosEventSink<R> {
    async fn emit(&self, event: NativePointerEvent) -> Result<(), InputError> {
        self.wait_until_appkit_ready().await?;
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
        let (sender, mut receiver) = channel(1);
        self.webview
            .with_webview(move |platform_webview| {
                let result = dispatch_event(&platform_webview, &event, &responder_position);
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
                "native pointer dispatch did not complete",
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
        // WKWebView may project an AppKit event into DOM pointer events on the
        // next main-loop turn. Keep the synthetic pressed-button mask stable
        // until that projection has had one display frame to settle.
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
            NativePointerPhase::Move => event.position.clone(),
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
    let content_width = bounds.width - bounds.safe_left - bounds.safe_right;
    let content_height = bounds.height - bounds.safe_top - bounds.safe_bottom;
    if x >= content_width || y >= content_height {
        return Err(Box::new(dispatch_error(
            InputErrorCode::ViewportOutOfBounds,
            "viewport target is outside the live WKWebView bounds",
            format!(
                "target=({}, {}); contentBounds=({}, {}); safeInsets=({}, {}, {}, {})",
                position.x,
                position.y,
                content_width,
                content_height,
                bounds.safe_top,
                bounds.safe_right,
                bounds.safe_bottom,
                bounds.safe_left,
            ),
        )));
    }

    Ok(ViewPoint {
        x: bounds.origin_x + bounds.safe_left + x,
        y: bounds.origin_y
            + if bounds.flipped {
                bounds.safe_top + y
            } else {
                bounds.height - bounds.safe_top - y
            },
    })
}

fn event_type(event: &NativePointerEvent) -> Result<NSEventType, Box<InputError>> {
    match event.phase {
        NativePointerPhase::Move => Ok(NSEventType::MouseMoved),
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

fn needs_appkit_activation(application_active: bool, window_key: bool) -> bool {
    !application_active || !window_key
}

#[allow(
    deprecated,
    reason = "the E2E-only plugin must take focus from the WDIO runner; cooperative activate() was live-verified to remain inactive"
)]
fn ensure_appkit_activation(application: &NSApplication, window: &NSWindow) -> bool {
    let requested = needs_appkit_activation(application.isActive(), window.isKeyWindow());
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
        application_active: application.isActive(),
        window_key: window.isKeyWindow(),
    })
}

fn dispatch_event(
    platform_webview: &tauri::webview::PlatformWebview,
    event: &NativePointerEvent,
    responder_position: &PointerPosition,
) -> Result<String, Box<InputError>> {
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
    let local = viewport_to_view_point(&view_bounds, &event.position)?;
    let responder_local = viewport_to_view_point(&view_bounds, responder_position)?;
    let window_point = webview.convertPoint_toView(
        NSPoint {
            x: local.x,
            y: local.y,
        },
        None,
    );
    let native_type = event_type(event)?;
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
    let native_event =
        NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            native_type,
            window_point,
            NSEventModifierFlags::empty(),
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
    set_pressed_mouse_buttons_override(pressed_buttons_mask)?;
    let simulate_mouse_move_selector = sel!(_simulateMouseMove:);
    let used_mouse_move_delivery = native_type == NSEventType::MouseMoved
        && webview.respondsToSelector(simulate_mouse_move_selector);
    if used_mouse_move_delivery {
        unsafe {
            let _: () = msg_send![
                webview,
                _simulateMouseMove: &*native_event
            ];
        }
    } else {
        window.sendEvent(&native_event);
    }
    let diagnostic = format!(
        "delivery=window-send-event phase={:?} eventType={:?} timestamp={timestamp:.6} systemUptime={:.6} activationRequested={activation_requested} activationPolicy={:?} appActive={} windowNumber={} eventWindowNumber={} windowCanBecomeKey={} windowKey={} windowMain={} firstResponderSet={first_responder_set} pressedButtonsMask={pressed_buttons_mask} mouseMoveViaWebview={used_mouse_move_delivery} webviewBounds=({:.3},{:.3},{:.3},{:.3}) safeAreaInsets=({:.3},{:.3},{:.3},{:.3}) viewport=({},{}) viewPoint=({:.3},{:.3}) windowPoint=({:.3},{:.3}) hitTestResponder={} responderTarget=({},{}) eventRefAvailable={} cgEventAvailable={} eventDispatched=true",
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
    Ok(diagnostic)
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
            phase,
            position,
            button: None,
            pressed_buttons,
        }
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
    fn viewport_coordinates_include_live_webview_safe_area_insets() {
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
            ViewPoint { x: 10.0, y: 32.0 }
        );
        assert!(viewport_to_view_point(&bounds, &PointerPosition { x: 1190, y: 767 }).is_err());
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
    fn appkit_activation_policy_requires_both_an_active_app_and_key_window() {
        assert!(needs_appkit_activation(false, false));
        assert!(needs_appkit_activation(true, false));
        assert!(needs_appkit_activation(false, true));
        assert!(!needs_appkit_activation(true, true));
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
