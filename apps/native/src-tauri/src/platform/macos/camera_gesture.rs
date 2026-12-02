//! AppKit may continue a canvas gesture already accepted by the editor. It
//! only offers presentation samples and never consumes or synthesizes input.
use std::cell::RefCell;
use std::ptr::NonNull;
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{SystemTime, UNIX_EPOCH};

use block2::RcBlock;
use objc2::rc::{Retained, Weak as WeakObjc};
use objc2::runtime::AnyObject;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSEvent, NSEventMask, NSEventModifierFlags, NSEventPhase, NSEventType, NSView,
};
use render_core::native_api::{CameraActivation, CameraMotion, RenderHost};
use serde::Deserialize;
use tauri::Manager;

// A discrete wheel event does not carry an end phase. Never reuse its
// accepted target for a new burst after this much input silence.
const WHEEL_CONTINUATION_MS: f64 = 250.;
// DOM event timestamps in the editor are rounded to whole milliseconds.
const EVENT_CLOCK_MARGIN_MS: f64 = 2.;
const WEBKIT_WHEEL_LINE_PIXELS: f32 = 40.;

thread_local! {
    static REGISTRATION: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WheelPolicy {
    min_zoom: f32,
    max_zoom: f32,
    max_wheel_delta: f32,
    zoom_coefficient: f32,
    pan_speed: f32,
}

impl WheelPolicy {
    fn valid(self) -> bool {
        [
            self.min_zoom,
            self.max_zoom,
            self.max_wheel_delta,
            self.zoom_coefficient,
            self.pan_speed,
        ]
        .iter()
        .all(|value| value.is_finite() && *value > 0.)
            && self.min_zoom <= self.max_zoom
    }

    fn motion(self, event: &NSEvent, anchor: [f32; 2]) -> CameraMotion {
        // WebKit's Cocoa wheel path uses precise scrolling deltas as pixels
        // and multiplies non-precise line deltas by pixelsPerLineStep().
        let [x, y] = if event.hasPreciseScrollingDeltas() {
            [
                event.scrollingDeltaX() as f32,
                event.scrollingDeltaY() as f32,
            ]
        } else {
            [
                event.deltaX() as f32 * WEBKIT_WHEEL_LINE_PIXELS,
                event.deltaY() as f32 * WEBKIT_WHEEL_LINE_PIXELS,
            ]
        };
        let flags = event.modifierFlags();
        if flags.intersects(NSEventModifierFlags::Command | NSEventModifierFlags::Control) {
            let exponent =
                y.clamp(-self.max_wheel_delta, self.max_wheel_delta) * self.zoom_coefficient;
            CameraMotion::Zoom {
                anchor,
                factor: 2_f32.powf(exponent),
                limits: [self.min_zoom, self.max_zoom],
            }
        } else if flags.contains(NSEventModifierFlags::Shift) {
            CameraMotion::Pan {
                delta: [if x != 0. { x } else { y } * self.pan_speed, 0.],
            }
        } else {
            CameraMotion::Pan {
                delta: [x * self.pan_speed, y * self.pan_speed],
            }
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum GestureKind {
    Drag,
    Wheel,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    kind: GestureKind,
    time_ms: f64,
    drag_button: Option<u8>,
    point: [f32; 2],
    bounds: [f32; 4],
    camera: [f32; 6],
    policy: WheelPolicy,
}

impl Receipt {
    fn valid(&self) -> bool {
        self.time_ms.is_finite()
            && self
                .bounds
                .iter()
                .chain(&self.point)
                .all(|value| value.is_finite())
            && self.bounds[2] > 0.
            && self.bounds[3] > 0.
            && self.drag_button.is_none_or(|button| button <= 1)
            && self.policy.valid()
    }
}

#[derive(Default)]
pub(crate) struct GestureRoutes(Mutex<InputRoutes>);

#[derive(Default)]
struct InputRoutes {
    current: Option<Route>,
    valid_from: f64,
}

fn event_clock_origin_ms() -> f64 {
    static ORIGIN: OnceLock<f64> = OnceLock::new();
    *ORIGIN.get_or_init(|| {
        let epoch_seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs_f64();
        // WebKit's performance.timeOrigin also stays fixed for the view.
        (epoch_seconds - objc2_quartz_core::CACurrentMediaTime()) * 1000.
    })
}

fn event_clock_now_ms() -> f64 {
    event_clock_origin_ms() + objc2_quartz_core::CACurrentMediaTime() * 1000.
}

struct Route {
    host: Weak<RenderHost>,
    owner: CameraActivation,
    camera_generation: u32,
    bounds: [f32; 4],
    policy: WheelPolicy,
    last_receipt: f64,
    drag: Option<Drag>,
    wheel: Option<Wheel>,
}

struct Drag {
    button: u8,
    point: [f32; 2],
    at: f64,
}

struct Wheel {
    point: [f32; 2],
    at: f64,
}

impl Wheel {
    fn continues(&self, point: [f32; 2], at: f64) -> bool {
        let age = at - self.at;
        age >= -EVENT_CLOCK_MARGIN_MS
            && age <= WHEEL_CONTINUATION_MS
            && (self.point[0] - point[0]).abs() <= 1.
            && (self.point[1] - point[1]).abs() <= 1.
    }
}

impl Route {
    fn matches(&self, host: &Arc<RenderHost>, owner: CameraActivation) -> bool {
        self.owner == owner && self.host.as_ptr() == Arc::as_ptr(host)
    }

    fn cancel(self) {
        if let Some(host) = self.host.upgrade() {
            host.cancel_camera_gesture(self.owner, self.camera_generation);
        }
    }

    fn observe(&mut self, event: &NSEvent, point: [f32; 2], at: f64) -> Option<CameraMotion> {
        if at <= self.last_receipt + EVENT_CLOCK_MARGIN_MS {
            return None;
        }
        let [left, top, width, height] = self.bounds;
        match event.r#type() {
            NSEventType::LeftMouseDragged | NSEventType::OtherMouseDragged => {
                let drag = self.drag.as_mut()?;
                if !matches!((drag.button, event.buttonNumber()), (0, 0) | (1, 2)) {
                    return None;
                }
                let previous = drag.point;
                drag.point = point;
                drag.at = at;
                Some(CameraMotion::Pan {
                    delta: [point[0] - previous[0], point[1] - previous[1]],
                })
            }
            NSEventType::LeftMouseUp | NSEventType::OtherMouseUp => {
                self.drag = None;
                None
            }
            NSEventType::ScrollWheel => {
                let wheel = self.wheel.as_mut()?;
                if event
                    .phase()
                    .intersects(NSEventPhase::Began | NSEventPhase::Cancelled)
                    || !wheel.continues(point, at)
                    || point[0] < left
                    || point[0] >= left + width
                    || point[1] < top
                    || point[1] >= top + height
                {
                    self.wheel = None;
                    return None;
                }
                wheel.at = at;
                Some(self.policy.motion(event, [point[0] - left, point[1] - top]))
            }
            _ => None,
        }
    }
}

impl GestureRoutes {
    pub(crate) fn sync(
        &self,
        host: &Arc<RenderHost>,
        owner: CameraActivation,
        camera_generation: u32,
        receipt: Option<Receipt>,
    ) {
        let mut routes = self.0.lock().unwrap_or_else(|error| error.into_inner());
        let valid_from = routes.valid_from;
        let current = &mut routes.current;
        let Some(receipt) = receipt else {
            if current.as_ref().is_some_and(|route| {
                route.matches(host, owner) && route.camera_generation == camera_generation
            }) {
                *current = None;
            }
            // Programmatic camera samples can be active without an AppKit route.
            host.cancel_camera_gesture(owner, camera_generation);
            return;
        };
        if !receipt.valid()
            || receipt.time_ms + EVENT_CLOCK_MARGIN_MS < valid_from
            || current
                .as_ref()
                .is_some_and(|route| receipt.time_ms <= route.last_receipt)
        {
            return;
        }
        if !host.acknowledge_camera_gesture(
            owner,
            camera_generation,
            receipt.time_ms + EVENT_CLOCK_MARGIN_MS,
            receipt.camera,
        ) {
            return;
        }
        if current
            .as_ref()
            .is_none_or(|route| {
                !route.matches(host, owner) || route.camera_generation != camera_generation
            })
        {
            if let Some(previous) = current.take() {
                previous.cancel();
            }
            *current = Some(Route {
                host: Arc::downgrade(host),
                owner,
                camera_generation,
                bounds: receipt.bounds,
                policy: receipt.policy,
                last_receipt: receipt.time_ms,
                drag: None,
                wheel: None,
            });
        }
        let route = current.as_mut().expect("installed above");
        if route.bounds != receipt.bounds {
            route.drag = None;
            route.wheel = None;
        }
        route.bounds = receipt.bounds;
        route.policy = receipt.policy;
        route.last_receipt = receipt.time_ms;
        if let GestureKind::Wheel = receipt.kind {
            route.wheel = Some(Wheel {
                point: receipt.point,
                at: route
                    .wheel
                    .as_ref()
                    .map_or(receipt.time_ms, |wheel| wheel.at.max(receipt.time_ms)),
            });
        }
        if let GestureKind::Drag = receipt.kind {
            if let Some(button) = receipt.drag_button {
                if route
                    .drag
                    .as_ref()
                    .is_none_or(|drag| drag.at <= receipt.time_ms + EVENT_CLOCK_MARGIN_MS)
                {
                    route.drag = Some(Drag {
                        button,
                        point: receipt.point,
                        at: receipt.time_ms,
                    });
                }
            }
        }
    }

    pub(crate) fn cancel(&self) {
        let mut routes = self.0.lock().unwrap_or_else(|error| error.into_inner());
        routes.valid_from = event_clock_now_ms();
        if let Some(route) = routes.current.take() {
            route.cancel();
        }
    }

    fn observe(&self, event: &NSEvent, point: [f32; 2], at: f64) {
        // A delayed acknowledgement must never hold the AppKit event loop.
        // Another drag sample catches up using the last admitted position.
        let Ok(mut routes) = self.0.try_lock() else {
            return;
        };
        if matches!(
            event.r#type(),
            NSEventType::LeftMouseDown | NSEventType::RightMouseDown | NSEventType::OtherMouseDown
        ) {
            routes.valid_from = at;
            if let Some(route) = routes.current.take() {
                route.cancel();
            }
            return;
        }
        if matches!(
            event.r#type(),
            NSEventType::LeftMouseUp | NSEventType::OtherMouseUp
        ) {
            routes.valid_from = at;
        }
        let current = &mut routes.current;
        let Some(route) = current.as_mut() else {
            return;
        };
        let Some(host) = route.host.upgrade() else {
            *current = None;
            return;
        };
        if let Some(motion) = route.observe(event, point, at) {
            host.offer_camera_gesture_motion(
                route.owner, route.camera_generation, at, motion,
            );
        }
    }
}

pub(crate) fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    event_clock_origin_ms();
    let owner = window.app_handle().clone();
    owner.manage(GestureRoutes::default());
    window.with_webview(move |webview| {
        // SAFETY: Tauri supplies its live WKWebView here on the main thread.
        let Some(view) = (unsafe { Retained::retain(webview.inner().cast::<NSView>()) }) else {
            return;
        };
        let view = WeakObjc::from_retained(&view);
        let observe = RcBlock::new(move |event: NonNull<NSEvent>| {
            if let (Some(mtm), Some(view)) = (MainThreadMarker::new(), view.load()) {
                // SAFETY: AppKit supplies this live event for the handler.
                let input = unsafe { event.as_ref() };
                if let (Some(event_window), Some(view_window)) = (input.window(mtm), view.window())
                {
                    if Retained::as_ptr(&event_window) == Retained::as_ptr(&view_window)
                        && view_window.isKeyWindow()
                    {
                        let point = view.convertPoint_fromView(input.locationInWindow(), None);
                        let bounds = view.bounds();
                        let x = point.x - bounds.origin.x;
                        let y = point.y - bounds.origin.y;
                        let y = if view.isFlipped() {
                            y
                        } else {
                            bounds.size.height - y
                        };
                        let at = event_clock_origin_ms() + input.timestamp() * 1000.;
                        owner
                            .state::<GestureRoutes>()
                            .observe(input, [x as f32, y as f32], at);
                    }
                }
            }
            event.as_ptr()
        });
        let mask = NSEventMask::LeftMouseDown
            | NSEventMask::LeftMouseDragged
            | NSEventMask::LeftMouseUp
            | NSEventMask::RightMouseDown
            | NSEventMask::OtherMouseDown
            | NSEventMask::OtherMouseDragged
            | NSEventMask::OtherMouseUp
            | NSEventMask::ScrollWheel;
        // SAFETY: this app-local monitor returns the unchanged event. It holds
        // a weak reference to the webview and runs only on the main thread.
        let registration =
            unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &observe) };
        REGISTRATION.with_borrow_mut(|current| *current = registration);
    })
}

pub(crate) fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() == "main"
        && matches!(
            event,
            tauri::WindowEvent::Focused(false)
                | tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. }
                | tauri::WindowEvent::Destroyed
        )
    {
        if let Some(routes) = window.try_state::<GestureRoutes>() {
            routes.cancel();
        }
    }
}
