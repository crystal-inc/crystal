//! AppKit may continue a drag or wheel stream already accepted by the editor.
//! WebKit always receives the original input and publishes the canonical pose.
#[cfg(feature = "e2e-runtime")]
mod measurement;
mod wheel;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{SystemTime, UNIX_EPOCH};

use block2::RcBlock;
use objc2::rc::{Retained, Weak as WeakObjc};
use objc2::runtime::AnyObject;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventType, NSView};
use render_core::native_api::{
    CameraActivation, CameraMotion, RenderHost, CAMERA_EVENT_CLOCK_MARGIN_MS,
};
use serde::Deserialize;
use tauri::Manager;

const MAX_PENDING_POINTS: usize = 128;

thread_local! {
    static REGISTRATION: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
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
    intent: u64,
    time_ms: f64,
    drag_button: Option<u8>,
    point: [f32; 2],
    bounds: [f32; 4],
    camera: [f32; 6],
}

impl Receipt {
    fn valid(&self) -> bool {
        self.intent != 0
            && self.time_ms.is_finite()
            && self
                .bounds
                .iter()
                .chain(&self.point)
                .all(|value| value.is_finite())
            && self.bounds[2] > 0.
            && self.bounds[3] > 0.
            && self.drag_button.is_none_or(|button| button <= 1)
    }
}

#[derive(Default)]
pub(crate) struct GestureRoutes(Mutex<InputRoutes>);

#[derive(Default)]
struct InputRoutes {
    current: Option<Route>,
    wheel: wheel::Wheel,
    valid_from: f64,
    press: Option<Press>,
    release_at: Option<f64>,
}

// Wall time minus media time (ms), as WebKit fixes `performance.timeOrigin`
// when a document starts loading. Media time stops while the Mac sleeps, so a
// document loaded after a sleep counts from a later origin. 0 = unmeasured.
static EVENT_CLOCK_ORIGIN_MS: AtomicU64 = AtomicU64::new(0);

fn measure_event_clock_origin_ms() -> f64 {
    let epoch_seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64();
    (epoch_seconds - objc2_quartz_core::CACurrentMediaTime()) * 1000.
}

fn event_clock_origin_ms() -> f64 {
    let bits = EVENT_CLOCK_ORIGIN_MS.load(Ordering::Acquire);
    if bits != 0 {
        return f64::from_bits(bits);
    }
    let measured = measure_event_clock_origin_ms();
    match EVENT_CLOCK_ORIGIN_MS.compare_exchange(
        0,
        measured.to_bits(),
        Ordering::AcqRel,
        Ordering::Acquire,
    ) {
        Ok(_) => measured,
        Err(current) => f64::from_bits(current),
    }
}

/// The editor's document started loading and its clock counts from now, so
/// native times on the previous origin no longer compare with its receipts.
pub(crate) fn on_page_load(webview: &tauri::Webview, event: tauri::webview::PageLoadEvent) {
    if webview.label() != "main" || !matches!(event, tauri::webview::PageLoadEvent::Started) {
        return;
    }
    EVENT_CLOCK_ORIGIN_MS.store(measure_event_clock_origin_ms().to_bits(), Ordering::Release);
    if let Some(routes) = webview.try_state::<GestureRoutes>() {
        routes.cancel();
    }
}

fn event_clock_now_ms() -> f64 {
    event_clock_origin_ms() + objc2_quartz_core::CACurrentMediaTime() * 1000.
}

struct Route {
    host: Weak<RenderHost>,
    owner: CameraActivation,
    camera_generation: u32,
    bounds: [f32; 4],
    last_receipt: f64,
    drag: Option<Drag>,
}

#[derive(Clone, Copy)]
struct PointerSample {
    point: [f32; 2],
    at: f64,
}

impl PointerSample {
    fn matches(self, point: [f32; 2], dom_time: f64) -> bool {
        // The two APIs may round the same CSS position to an adjacent fraction.
        (self.at - dom_time).abs() <= CAMERA_EVENT_CLOCK_MARGIN_MS
            && (self.point[0] - point[0]).abs() <= 0.5
            && (self.point[1] - point[1]).abs() <= 0.5
    }
}

#[derive(Clone, Copy)]
struct Press {
    button: u8,
    sample: PointerSample,
}

struct Drag {
    button: u8,
    confirmed: PointerSample,
    pending: VecDeque<PointerSample>,
    last_native_at: f64,
}

impl Drag {
    fn new(button: u8, confirmed: PointerSample) -> Self {
        Self {
            button,
            confirmed,
            pending: VecDeque::new(),
            last_native_at: confirmed.at,
        }
    }

    fn latest(&self) -> PointerSample {
        self.pending.back().copied().unwrap_or(self.confirmed)
    }

    fn record(&mut self, mut sample: PointerSample) -> Option<(f64, CameraMotion)> {
        let previous = self.latest();
        if sample.at < self.last_native_at || sample.at < self.confirmed.at {
            return None;
        }
        self.last_native_at = sample.at;
        // Preserve the AppKit dispatch order even when its clock also ties.
        sample.at = sample.at.max(previous.at.next_up());
        if self.pending.len() == MAX_PENDING_POINTS {
            self.pending.pop_front();
        }
        self.pending.push_back(sample);
        Some((
            sample.at,
            CameraMotion {
                delta: [
                    sample.point[0] - previous.point[0],
                    sample.point[1] - previous.point[1],
                ],
            },
        ))
    }

    fn receipt_frontier(&self, receipt: PointerSample) -> Option<f64> {
        if let Some(sample) = self
            .pending
            .iter()
            .copied()
            .filter(|sample| sample.matches(receipt.point, receipt.at))
            .min_by(|a, b| {
                let score = |sample: &PointerSample| {
                    (sample.point[0] - receipt.point[0]).abs()
                        + (sample.point[1] - receipt.point[1]).abs()
                };
                score(a).total_cmp(&score(b)).then_with(|| {
                    (a.at - receipt.at)
                        .abs()
                        .total_cmp(&(b.at - receipt.at).abs())
                })
            })
        {
            return Some(sample.at);
        }
        // A dropped native sample can leave a delta spanning more than one DOM
        // event. Without a matching point we cannot split that delta safely.
        self.frontier_after_native_tail(receipt.at)
    }

    fn frontier_after_native_tail(&self, at: f64) -> Option<f64> {
        (self.pending.is_empty() || at > self.latest().at + CAMERA_EVENT_CLOCK_MARGIN_MS)
            .then(|| at.max(self.confirmed.at))
    }

    fn acknowledge_wheel(&mut self, through: f64) {
        // A wheel position does not identify a mouse-drag endpoint.
        self.acknowledge(PointerSample {
            at: through,
            point: self.latest().point,
        });
    }

    fn acknowledge(&mut self, sample: PointerSample) {
        self.confirmed = sample;
        while self
            .pending
            .front()
            .is_some_and(|point| point.at <= sample.at)
        {
            self.pending.pop_front();
        }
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

    fn observe(&mut self, event: &NSEvent, sample: PointerSample) -> Option<(f64, CameraMotion)> {
        match event.r#type() {
            NSEventType::LeftMouseDragged | NSEventType::OtherMouseDragged => {
                let drag = self.drag.as_mut()?;
                if !matches!((drag.button, event.buttonNumber()), (0, 0) | (1, 2)) {
                    return None;
                }
                drag.record(sample)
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
        let press = routes.press;
        let release_at = routes.release_at;
        let Some(receipt) = receipt else {
            routes.wheel = wheel::Wheel::default();
            let current = &mut routes.current;
            if current.as_ref().is_some_and(|route| {
                route.matches(host, owner) && route.camera_generation == camera_generation
            }) {
                *current = None;
            }
            // Programmatic camera samples can be active without an AppKit route.
            host.cancel_camera_gesture(owner, camera_generation);
            return;
        };
        let terminal_drag =
            matches!(receipt.kind, GestureKind::Drag) && receipt.drag_button.is_none();
        let live_drag = matches!(receipt.kind, GestureKind::Drag) && !terminal_drag;
        let sample = PointerSample {
            point: receipt.point,
            at: receipt.time_ms,
        };
        let pressed_here = press.filter(|press| {
            live_drag
                && receipt.drag_button == Some(press.button)
                && press.sample.matches(sample.point, sample.at)
        });
        // AppKit already observed the release of this press. Pair its time
        // with the terminal receipt even if DOM rounds its pointer differently.
        let released_here = release_at.filter(|released_at| {
            terminal_drag && (released_at - sample.at).abs() <= CAMERA_EVENT_CLOCK_MARGIN_MS
        });
        if !receipt.valid()
            || (sample.at < valid_from && pressed_here.is_none() && released_here.is_none())
            || (live_drag && release_at.is_some())
            || routes
                .current
                .as_ref()
                .is_some_and(|route| receipt.time_ms < route.last_receipt)
        {
            return;
        }
        let matched = if matches!(receipt.kind, GestureKind::Wheel) && press.is_none() {
            routes.wheel.confirm(sample)
        } else {
            None
        };
        #[cfg(feature = "e2e-runtime")]
        if matches!(receipt.kind, GestureKind::Wheel) {
            measurement::receipt(
                receipt.time_ms - event_clock_origin_ms(),
                receipt.camera,
                matched.is_some(),
            );
        }
        let current = &mut routes.current;
        let drag = current.as_ref().and_then(|route| {
            (route.matches(host, owner)
                && route.camera_generation == camera_generation
                && route.bounds == receipt.bounds)
                .then_some(route.drag.as_ref())
                .flatten()
        });
        let through = if terminal_drag {
            // Native mouse-up bounds the same drag. If its monitor was busy,
            // the editor's terminal receipt still covers every observed delta.
            drag.map(|drag| drag.latest().at)
                .into_iter()
                .chain(released_here)
                .fold(sample.at, f64::max)
        } else if let Some(drag) = drag {
            let frontier = if live_drag {
                drag.receipt_frontier(sample)
            } else {
                // Wheel has no matching raw drag point. Don't split a native
                // delta around an ambiguous wheel receipt; the ordered frame
                // still applies the exact wheel camera.
                drag.frontier_after_native_tail(sample.at)
            };
            let Some(through) = frontier else {
                return;
            };
            through
        } else if let Some(press) = pressed_here {
            press.sample.at
        } else {
            matched
                .filter(|_| wheel::enabled())
                .unwrap_or(receipt.time_ms)
        };
        if !host.acknowledge_camera_gesture(
            owner,
            camera_generation,
            receipt.intent,
            through,
            receipt.camera,
        ) {
            return;
        }
        if current.as_ref().is_none_or(|route| {
            !route.matches(host, owner) || route.camera_generation != camera_generation
        }) {
            if let Some(previous) = current.take() {
                previous.cancel();
            }
            *current = Some(Route {
                host: Arc::downgrade(host),
                owner,
                camera_generation,
                bounds: receipt.bounds,
                last_receipt: receipt.time_ms,
                drag: None,
            });
        }
        let route = current.as_mut().expect("installed above");
        if route.bounds != receipt.bounds {
            route.drag = None;
        }
        route.bounds = receipt.bounds;
        route.last_receipt = receipt.time_ms;
        let confirmed = PointerSample {
            at: through,
            ..sample
        };
        if terminal_drag {
            route.drag = None;
        } else if let Some(drag) = route.drag.as_mut() {
            if live_drag {
                drag.acknowledge(confirmed);
            } else {
                drag.acknowledge_wheel(through);
            }
        } else if live_drag {
            if let Some(press) = press.filter(|press| receipt.drag_button == Some(press.button)) {
                route.drag = Some(Drag::new(press.button, confirmed));
            }
        }
    }

    pub(crate) fn cancel(&self) {
        let mut routes = self.0.lock().unwrap_or_else(|error| error.into_inner());
        routes.wheel = wheel::Wheel::default();
        routes.valid_from = event_clock_now_ms();
        routes.press = None;
        routes.release_at = None;
        if let Some(route) = routes.current.take() {
            route.cancel();
        }
    }

    fn observe_wheel(&self, event: &NSEvent, point: [f32; 2], synthetic: bool) {
        #[cfg(feature = "e2e-runtime")]
        let start = objc2_quartz_core::CACurrentMediaTime() * 1000.;
        let raw = event.timestamp() * 1000.;
        let sample = PointerSample {
            point,
            at: event_clock_origin_ms() + raw,
        };
        let _accepted = self.0.try_lock().is_ok_and(|mut routes| {
            let InputRoutes {
                wheel,
                current,
                press,
                ..
            } = &mut *routes;
            // Keep receipt matching active in both measured configurations.
            let route = if wheel::enabled() && press.is_none() {
                current.as_ref()
            } else {
                None
            };
            wheel.observe(event, sample, route, synthetic)
        });
        #[cfg(feature = "e2e-runtime")]
        {
            use objc2_app_kit::NSEventModifierFlags as Flags;
            measurement::input(
                raw,
                start,
                [
                    -event.scrollingDeltaX() as f32,
                    -event.scrollingDeltaY() as f32,
                ],
                event
                    .modifierFlags()
                    .intersects(Flags::Control | Flags::Command),
                _accepted,
            );
        }
    }

    fn observe(&self, event: &NSEvent, point: [f32; 2], at: f64) {
        if event.r#type() == NSEventType::ScrollWheel {
            self.observe_wheel(event, point, false);
            return;
        }
        // A delayed acknowledgement must never hold the AppKit event loop.
        // Another drag sample catches up using the last admitted position.
        let Ok(mut routes) = self.0.try_lock() else {
            return;
        };
        let sample = PointerSample { point, at };
        if matches!(
            event.r#type(),
            NSEventType::LeftMouseDown | NSEventType::RightMouseDown | NSEventType::OtherMouseDown
        ) {
            routes.wheel = wheel::Wheel::default();
            routes.valid_from = at;
            routes.press = match event.buttonNumber() {
                0 => Some(Press { button: 0, sample }),
                2 => Some(Press { button: 1, sample }),
                _ => None,
            };
            routes.release_at = None;
            if let Some(route) = routes.current.take() {
                route.cancel();
            }
            return;
        }
        if matches!(
            event.r#type(),
            NSEventType::LeftMouseUp | NSEventType::OtherMouseUp
        ) && routes
            .press
            .is_some_and(|press| matches!((press.button, event.buttonNumber()), (0, 0) | (1, 2)))
        {
            routes.valid_from = at;
            routes.press = None;
            routes.release_at = Some(at);
            return;
        }
        if routes.press.is_none() {
            return;
        }
        let current = &mut routes.current;
        let Some(route) = current.as_mut() else {
            return;
        };
        let Some(host) = route.host.upgrade() else {
            *current = None;
            return;
        };
        if let Some((through, motion)) = route.observe(event, sample) {
            host.offer_camera_gesture_motion(route.owner, route.camera_generation, through, motion);
        }
    }
}

pub(crate) fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    event_clock_origin_ms();
    let owner = window.app_handle().clone();
    owner.manage(GestureRoutes::default());
    #[cfg(feature = "e2e-runtime")]
    {
        measurement::install();
        let app = owner.clone();
        tauri_plugin_crystal_e2e_runtime::observe_wheel(move |event, point| {
            app.state::<GestureRoutes>()
                .observe_wheel(event, point, true);
        });
    }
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
                let at = event_clock_origin_ms() + input.timestamp() * 1000.;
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
                        owner
                            .state::<GestureRoutes>()
                            .observe(input, [x as f32, y as f32], at);
                    }
                }
            }
            event.as_ptr()
        });
        let wheel_mask = if wheel::enabled() {
            NSEventMask::ScrollWheel
        } else {
            NSEventMask::empty()
        };
        let mask = wheel_mask
            | NSEventMask::LeftMouseDown
            | NSEventMask::LeftMouseDragged
            | NSEventMask::LeftMouseUp
            | NSEventMask::RightMouseDown
            | NSEventMask::OtherMouseDown
            | NSEventMask::OtherMouseDragged
            | NSEventMask::OtherMouseUp;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(at: f64, x: f32) -> PointerSample {
        PointerSample { point: [x, 0.], at }
    }

    #[test]
    fn rounded_dom_receipts_only_cover_the_matching_appkit_sample() {
        let mut drag = Drag::new(0, sample(100., 0.));
        assert_eq!(drag.record(sample(101.25, 10.)).unwrap().1.delta, [10., 0.]);
        assert_eq!(drag.record(sample(101.75, 30.)).unwrap().1.delta, [20., 0.]);

        assert_eq!(drag.receipt_frontier(sample(101., 10.)), Some(101.25));
        drag.acknowledge(sample(101.25, 10.));
        assert_eq!(drag.latest().point, [30., 0.]);
        assert_eq!(drag.receipt_frontier(sample(101., 30.)), Some(101.75));
        drag.acknowledge(sample(101.75, 30.));
        assert!(drag.pending.is_empty());
        assert_eq!(drag.record(sample(102., 40.)).unwrap().1.delta, [10., 0.]);
    }

    #[test]
    fn unmatched_receipt_cannot_split_a_delta_to_a_newer_native_point() {
        let mut drag = Drag::new(0, sample(100., 0.));
        drag.record(sample(103., 30.));

        // The native monitor missed x=10. A receipt at x=10 cannot safely
        // rebase the already-published native delta from x=0 to x=30.
        assert_eq!(drag.receipt_frontier(sample(101., 10.)), None);
        assert_eq!(drag.receipt_frontier(sample(103., 30.)), Some(103.));
        assert_eq!(drag.receipt_frontier(sample(106., 40.)), Some(106.));
    }

    #[test]
    fn wheel_waits_for_a_safe_frontier_and_keeps_the_native_drag_point() {
        let mut drag = Drag::new(0, sample(100., 0.));
        drag.record(sample(103., 30.));
        assert_eq!(drag.frontier_after_native_tail(101.), None);
        let through = drag.frontier_after_native_tail(106.).unwrap();
        drag.acknowledge_wheel(through);
        assert!(drag.pending.is_empty());
        assert_eq!(drag.record(sample(108., 40.)).unwrap().1.delta, [10., 0.]);
    }
}
