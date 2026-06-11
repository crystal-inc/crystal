// native-hybrid-spike — Task B.3 / spike #0c.
//
// THROWAWAY spike validating the renderer-v2 native-hybrid direction (spec §14.1).
// One NSWindow (winit), two sibling regions composed by Core Animation:
//   LEFT  (canvas region): a CAMetalLayer rendered by Skia-Metal (gradient + rects
//          + a moving rect driven by forwarded input — reuses the B.2 frame).
//   RIGHT (web region):    a WKWebView via wry `build_as_child`, loading a local page.
//
// Four gate harnesses are wired (the HUMAN reads the printed measurements):
//   G1 — native input → JS → native round-trip latency (synthetic CGEvent generator).
//   G2 — transparent overlay toggle (visual; human judges flicker).
//   G3 — IME (contenteditable in the page; human types CJK/dead-keys/emoji).
//   G4 — custom-protocol IPC delta throughput/latency (rAF fetch loop in the page).
//   G5 — referenced in RESULTS.md (wasm gzip size, measured elsewhere).
//
// This file is meant to COMPILE + LINK and be run interactively by a human
// (`cargo run` opens a window + blocks; it is NOT a headless test).
#![allow(deprecated)]

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("native-hybrid-spike is macOS-only.");
}

#[cfg(target_os = "macos")]
fn main() {
    app::run();
}

#[cfg(target_os = "macos")]
mod app {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::ProtocolObject;
    use objc2_core_foundation::CGSize;
    use objc2_metal::{
        MTLCommandBuffer, MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice,
    };
    use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};

    use objc2_app_kit::NSView;

    use skia_safe::{
        gpu::{self, backend_render_targets, mtl, SurfaceOrigin},
        scalar, Color, Color4f, ColorType, Paint, Point, Rect as SkRect, TileMode,
    };

    use winit::{
        application::ApplicationHandler,
        dpi::{LogicalSize, PhysicalPosition, PhysicalSize, Size as WinitSize},
        event::WindowEvent,
        event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
        keyboard::Key,
        raw_window_handle::HasWindowHandle,
        window::{Window, WindowAttributes, WindowId},
    };

    use wry::dpi::{LogicalPosition, LogicalSize as WryLogicalSize};
    use wry::http::{header, Request, Response};
    use wry::{Rect as WryRect, WebView, WebViewBuilder};

    // Layout: the web region occupies the right WEB_WIDTH logical points; the
    // canvas (Metal) region fills the remainder on the left.
    const WINDOW_WIDTH: u32 = 1200;
    const WINDOW_HEIGHT: u32 = 700;
    const WEB_WIDTH: u32 = 400;

    /// Shared measurement state, written from wry's IPC + custom-protocol closures
    /// (which run on the main thread) and from the winit event loop. Wrapped in a
    /// Mutex because the closures capture it by `move` and are `Fn` (re-entrant).
    struct Metrics {
        // G1 — seq → t_origin for the native→JS→native round-trip.
        g1_inflight: HashMap<u64, Instant>,
        g1_samples: Vec<Duration>,
        // G4 — custom-protocol inter-arrival + per-call handling latency.
        g4_last_arrival: Option<Instant>,
        g4_intervals: Vec<Duration>,
        g4_call_count: u64,
        g4_bytes_total: u64,
    }

    impl Metrics {
        fn new() -> Self {
            Self {
                g1_inflight: HashMap::new(),
                g1_samples: Vec::new(),
                g4_last_arrival: None,
                g4_intervals: Vec::new(),
                g4_call_count: 0,
                g4_bytes_total: 0,
            }
        }
    }

    /// Quantile helper (nearest-rank) over a sample vector of durations (µs).
    fn percentile_us(samples: &[Duration], q: f64) -> f64 {
        if samples.is_empty() {
            return f64::NAN;
        }
        let mut us: Vec<f64> = samples.iter().map(|d| d.as_secs_f64() * 1e6).collect();
        us.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let rank = ((q * (us.len() as f64 - 1.0)).round()) as usize;
        us[rank]
    }

    /// The `CAMetalLayer` lives on the main thread (bound to the NSView), but we
    /// hand it to the render thread so drawable acquisition + present happen
    /// off-main. Core Animation permits `nextDrawable`/present from a background
    /// thread (each frame wrapped in its own autoreleasepool), so this newtype's
    /// `Send` is sound for our usage: ONLY the render thread touches the layer's
    /// drawables after spawn; the main thread keeps the same `Retained` handle but
    /// only calls `setDrawableSize` (thread-safe — it just queues a CA property
    /// write). No mutable Rust-side state is shared, so there is no data race.
    struct SendLayer(Retained<CAMetalLayer>);
    // SAFETY: see the doc comment above — the layer is only used for drawable
    // acquisition on the render thread; CA layer property writes are internally
    // synchronized. We never alias a non-thread-safe Rust borrow across threads.
    unsafe impl Send for SendLayer {}

    /// State shared between the main (input) thread and the render thread.
    /// `cursor_x_bits` is an f32 stored as its bit pattern; `drawable_size` is the
    /// (width, height) in pixels updated by main on `Resized`. `stop` / `pause`
    /// drive the render loop's lifecycle. All lock-free except the size mutex,
    /// which is contended at most once per resize.
    struct RenderShared {
        cursor_x_bits: AtomicU32,
        drawable_size: Mutex<(f64, f64)>,
        stop: AtomicBool,
        pause: AtomicBool,
    }

    /// Holds the main-thread side of the off-main renderer: the join handle (to
    /// stop + join on exit) and the shared state the main thread writes to.
    struct RenderThread {
        handle: Option<JoinHandle<()>>,
        shared: Arc<RenderShared>,
    }

    struct AppState {
        window: Option<Window>,
        webview: Option<WebView>,
        // The CAMetalLayer stays on main (bound to the NSView) so we can call
        // setDrawableSize on resize; the render thread holds a cloned Retained.
        layer: Option<Retained<CAMetalLayer>>,
        // Off-main renderer: spawned in `resumed`, joined in `exiting`.
        render: Option<RenderThread>,
        metrics: Arc<Mutex<Metrics>>,
        // Monotonic seq generator for G1.
        seq: Arc<AtomicU64>,
        // G1 synthetic-motion generator "running" flag (shared with the thread).
        g1_running: Arc<AtomicBool>,
        // Current overlay (G2) mode: false = side-by-side, true = transparent overlay.
        overlay_mode: bool,
        // Cached scale factor + sizes for bounds propagation.
        scale: f64,
        size: PhysicalSize<u32>,
        // A moving rect position driven by forwarded cursor X (G1 visual feedback).
        // Pushed into RenderShared.cursor_x_bits each cursor-move so the off-main
        // render thread can read it (proves main→render data flow).
        cursor_canvas_x: f32,
        // Render-thread pause toggle ('n'). false = render thread RUNNING (load ON,
        // the decisive G1-under-off-main-render-load condition); true = paused (no
        // GPU load, the ~0.2ms baseline). Toggling clears G1 samples.
        render_paused: bool,
    }

    impl AppState {
        fn new() -> Self {
            Self {
                window: None,
                webview: None,
                layer: None,
                render: None,
                metrics: Arc::new(Mutex::new(Metrics::new())),
                seq: Arc::new(AtomicU64::new(0)),
                g1_running: Arc::new(AtomicBool::new(false)),
                overlay_mode: false,
                scale: 1.0,
                size: PhysicalSize::new(WINDOW_WIDTH, WINDOW_HEIGHT),
                cursor_canvas_x: 0.0,
                render_paused: false,
            }
        }

        /// The web region's logical rect within the window (right column).
        fn web_rect(&self) -> WryRect {
            let logical_w = self.size.width as f64 / self.scale;
            let logical_h = self.size.height as f64 / self.scale;
            if self.overlay_mode {
                // Overlay: webview covers the WHOLE window, transparent, sitting
                // over the Metal canvas. (G2 visual test.)
                WryRect {
                    position: LogicalPosition::new(0.0, 0.0).into(),
                    size: WryLogicalSize::new(logical_w, logical_h).into(),
                }
            } else {
                let web_w = WEB_WIDTH as f64;
                WryRect {
                    position: LogicalPosition::new(logical_w - web_w, 0.0).into(),
                    size: WryLogicalSize::new(web_w, logical_h).into(),
                }
            }
        }

        /// Canvas (Metal) drawable size in PIXELS = logical points × backingScale.
        /// In side-by-side mode the canvas occupies the left column; in overlay
        /// mode it occupies the full window (the webview floats transparently above).
        fn canvas_drawable_size(&self) -> (f64, f64) {
            let full_h = self.size.height as f64;
            let canvas_logical_w = if self.overlay_mode {
                self.size.width as f64 / self.scale
            } else {
                (self.size.width as f64 / self.scale) - WEB_WIDTH as f64
            };
            (canvas_logical_w * self.scale, full_h)
        }
    }

    pub fn run() {
        let event_loop = EventLoop::new().expect("create event loop");
        event_loop.set_control_flow(ControlFlow::Poll);
        let mut state = AppState::new();
        // winit 0.30 crashes on exit (rust-windowing/winit#3668); the
        // autoreleasepool mirrors the upstream skia-safe example.
        autoreleasepool(|_| {
            event_loop.run_app(&mut state).expect("run_app");
        });
    }

    impl ApplicationHandler for AppState {
        fn resumed(&mut self, event_loop: &ActiveEventLoop) {
            if self.window.is_some() {
                return;
            }

            // 1. Create the NSWindow via winit.
            let attrs = WindowAttributes::default()
                .with_title("native-hybrid-spike (#0c)")
                .with_inner_size(WinitSize::Logical(LogicalSize::new(
                    WINDOW_WIDTH as f64,
                    WINDOW_HEIGHT as f64,
                )));
            let window = event_loop.create_window(attrs).expect("create_window");
            self.scale = window.scale_factor();
            self.size = window.inner_size();

            // 2. Attach a CAMetalLayer to the window's NSView (canvas region).
            //    The layer is created + bound on the MAIN thread (Core Animation
            //    requires the NSView<->layer binding on main), but Skia/Metal
            //    rendering moves to a dedicated thread (below).
            let (dw, dh) = self.canvas_drawable_size();
            let layer = build_canvas_layer(&window, (dw, dh));

            // 3. Spawn the off-main render thread. It creates its OWN MTLDevice +
            //    command queue + Skia DirectContext (DirectContext is !Send, so it
            //    MUST be constructed on the thread that uses it) and renders in a
            //    tight loop, reading cursor X + drawable size from RenderShared.
            let shared = Arc::new(RenderShared {
                cursor_x_bits: AtomicU32::new(0.0_f32.to_bits()),
                drawable_size: Mutex::new((dw, dh)),
                stop: AtomicBool::new(false),
                pause: AtomicBool::new(false),
            });
            let send_layer = SendLayer(layer.clone());
            let thread_shared = shared.clone();
            let handle = std::thread::Builder::new()
                .name("offmain-render".into())
                .spawn(move || render_thread_main(send_layer, thread_shared))
                .expect("spawn render thread");
            self.render = Some(RenderThread {
                handle: Some(handle),
                shared,
            });
            self.layer = Some(layer);

            // 4. Build the wry WebView as a child for the web region.
            let webview = build_webview(
                &window,
                self.web_rect(),
                self.metrics.clone(),
                self.overlay_mode,
            );
            self.webview = Some(webview);

            print_keymap();
            self.window = Some(window);
            // No request_redraw for rendering: the render thread drives the canvas.
            // (Resize events still re-propagate bounds; see window_event.)
        }

        fn window_event(
            &mut self,
            event_loop: &ActiveEventLoop,
            _id: WindowId,
            event: WindowEvent,
        ) {
            match event {
                WindowEvent::CloseRequested => event_loop.exit(),

                WindowEvent::Resized(new_size) => {
                    self.size = new_size;
                    if let Some(w) = &self.window {
                        self.scale = w.scale_factor();
                    }
                    // Propagate the new drawable size to the render thread via the
                    // shared mutex; the render thread owns setDrawableSize so only
                    // ONE thread ever writes that CA property (no resize race).
                    let (dw, dh) = self.canvas_drawable_size();
                    if let Some(rt) = &self.render {
                        *rt.shared.drawable_size.lock().unwrap() = (dw, dh);
                    }
                    // Propagate to the webview bounds (logical points).
                    if let Some(wv) = &self.webview {
                        let _ = wv.set_bounds(self.web_rect());
                    }
                }

                WindowEvent::CursorMoved { position, .. } => {
                    // G1: stamp t_origin under a fresh seq and forward to JS.
                    self.on_cursor_moved(position);
                }

                WindowEvent::KeyboardInput { event, .. } => {
                    if event.state.is_pressed() {
                        self.on_key(event_loop, &event.logical_key);
                    }
                }

                WindowEvent::RedrawRequested => {
                    // Rendering moved off-main: the dedicated render thread owns
                    // the canvas. The main thread does NO drawing here, so input
                    // forwarding (G1) is never gated by drawable acquisition.
                }

                _ => {}
            }
        }

        fn exiting(&mut self, _event_loop: &ActiveEventLoop) {
            // Stop + join the render thread so it releases the drawable/layer
            // before the window tears down.
            if let Some(rt) = &mut self.render {
                rt.shared.stop.store(true, Ordering::SeqCst);
                if let Some(h) = rt.handle.take() {
                    let _ = h.join();
                }
            }
        }
    }

    impl AppState {
        fn on_cursor_moved(&mut self, position: PhysicalPosition<f64>) {
            // Track cursor X within the canvas region for the moving-rect feedback.
            let (cw, _) = self.canvas_drawable_size();
            let px = (position.x * self.scale).min(cw.max(1.0));
            self.cursor_canvas_x = px as f32;
            // Push cursor X to the render thread (lock-free) — proves the main→
            // render data path while rendering off-main.
            if let Some(rt) = &self.render {
                rt.shared
                    .cursor_x_bits
                    .store((px as f32).to_bits(), Ordering::Relaxed);
            }

            // G1 round-trip: only meaningful while a webview exists.
            let Some(wv) = &self.webview else { return };
            let seq = self.seq.fetch_add(1, Ordering::Relaxed);
            {
                let mut m = self.metrics.lock().unwrap();
                m.g1_inflight.insert(seq, Instant::now());
                // Bound the in-flight map so a JS hiccup can't grow it forever.
                if m.g1_inflight.len() > 4096 {
                    m.g1_inflight.clear();
                }
            }
            let _ = wv.evaluate_script(&format!("window.__nativeInput && window.__nativeInput({seq})"));
        }

        fn on_key(&mut self, event_loop: &ActiveEventLoop, key: &Key) {
            let ch = match key {
                Key::Character(s) => s.as_str().to_ascii_lowercase(),
                Key::Named(winit::keyboard::NamedKey::Escape) => {
                    event_loop.exit();
                    return;
                }
                _ => return,
            };
            match ch.as_str() {
                // G1 — start the synthetic-motion generator (~120 Hz for 10 s).
                "g" => self.start_g1_generator(),
                // G4 — trigger the page's rAF fetch loop.
                "i" => {
                    if let Some(wv) = &self.webview {
                        // Reset G4 counters then start the loop.
                        {
                            let mut m = self.metrics.lock().unwrap();
                            m.g4_last_arrival = None;
                            m.g4_intervals.clear();
                            m.g4_call_count = 0;
                            m.g4_bytes_total = 0;
                        }
                        let _ = wv.evaluate_script("window.__startG4 && window.__startG4()");
                        println!("[G4] started rAF fetch('glz://ipc') loop for ~10s; results print on 'r'.");
                    }
                }
                // G2 — toggle transparent overlay vs side-by-side.
                "t" => self.toggle_overlay(),
                // Toggle the OFF-MAIN render thread's pause (the decisive G1 test).
                // Default = render thread RUNNING (continuous off-main GPU load) →
                // 'r' then measures G1 UNDER off-main render load. Paused = no GPU
                // load → the ~0.2ms baseline. Either way the input path on main is
                // untouched. Clears G1 samples so each phase measures clean.
                "n" => {
                    self.render_paused = !self.render_paused;
                    if let Some(rt) = &self.render {
                        rt.shared.pause.store(self.render_paused, Ordering::SeqCst);
                    }
                    {
                        let mut m = self.metrics.lock().unwrap();
                        m.g1_inflight.clear();
                        m.g1_samples.clear();
                    }
                    println!(
                        "[G1] off-main render thread {} — G1 samples cleared; move the mouse over the canvas, then 'r'.",
                        if self.render_paused {
                            "PAUSED (no render load → baseline)"
                        } else {
                            "RUNNING (off-main render load → decisive number)"
                        }
                    );
                }
                // Report — print the accumulated G1 + G4 stats.
                "r" => self.report(),
                _ => {}
            }
        }

        fn toggle_overlay(&mut self) {
            self.overlay_mode = !self.overlay_mode;
            // Resize the Metal canvas (full window in overlay mode) by pushing the
            // new drawable size to the render thread, which owns setDrawableSize.
            let (dw, dh) = self.canvas_drawable_size();
            if let Some(rt) = &self.render {
                *rt.shared.drawable_size.lock().unwrap() = (dw, dh);
            }
            // Move + (re)set transparency on the webview. wry's transparency is a
            // build-time attr; for the spike we approximate by toggling bounds +
            // injecting a body-background change so the human can judge flicker.
            if let Some(wv) = &self.webview {
                let _ = wv.set_bounds(self.web_rect());
                let bg = if self.overlay_mode {
                    "transparent"
                } else {
                    "var(--page-bg)"
                };
                let _ = wv.evaluate_script(&format!(
                    "document.documentElement.style.background='{bg}';document.body.style.background='{bg}';window.__setOverlay&&window.__setOverlay({});",
                    self.overlay_mode
                ));
            }
            println!(
                "[G2] overlay_mode = {} ({})",
                self.overlay_mode,
                if self.overlay_mode {
                    "transparent overlay over canvas"
                } else {
                    "side-by-side"
                }
            );
        }

        fn start_g1_generator(&mut self) {
            if self.g1_running.swap(true, Ordering::SeqCst) {
                println!("[G1] generator already running.");
                return;
            }
            // Compute the canvas region's screen rect so synthetic moves land over it.
            let (origin, region) = self.canvas_screen_rect();
            let running = self.g1_running.clone();
            {
                let mut m = self.metrics.lock().unwrap();
                m.g1_inflight.clear();
                m.g1_samples.clear();
            }
            println!("[G1] synthetic-motion generator started (~120 Hz, 10s). Results print on 'r'.");
            std::thread::spawn(move || {
                use core_graphics::event::{
                    CGEvent, CGEventTapLocation, CGEventType, CGMouseButton,
                };
                use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
                use core_graphics::geometry::CGPoint;

                let source = match CGEventSource::new(CGEventSourceStateID::HIDSystemState) {
                    Ok(s) => s,
                    Err(_) => {
                        running.store(false, Ordering::SeqCst);
                        eprintln!("[G1] could not create CGEventSource.");
                        return;
                    }
                };
                let deadline = Instant::now() + Duration::from_secs(10);
                let mut i = 0u32;
                while Instant::now() < deadline {
                    // Sweep horizontally across the canvas region.
                    let t = (i % 200) as f64 / 200.0;
                    let x = origin.0 + t * region.0;
                    let y = origin.1 + region.1 * 0.5;
                    if let Ok(ev) = CGEvent::new_mouse_event(
                        source.clone(),
                        CGEventType::MouseMoved,
                        CGPoint::new(x, y),
                        CGMouseButton::Left,
                    ) {
                        ev.post(CGEventTapLocation::HID);
                    }
                    i = i.wrapping_add(1);
                    // ~120 Hz.
                    std::thread::sleep(Duration::from_micros(8_333));
                }
                running.store(false, Ordering::SeqCst);
                println!("[G1] generator finished. Press 'r' for p50/p99.");
            });
        }

        /// Screen-space rect of the canvas region: (origin_x, origin_y), (w, h) in
        /// global display coordinates. The spike approximates the window's screen
        /// origin via the winit outer position; good enough for the generator to
        /// land moves over the canvas (latency math is independent of exact origin).
        fn canvas_screen_rect(&self) -> ((f64, f64), (f64, f64)) {
            let (ox, oy) = self
                .window
                .as_ref()
                .and_then(|w| w.outer_position().ok())
                .map(|p| (p.x as f64, p.y as f64))
                .unwrap_or((0.0, 0.0));
            let logical_w = self.size.width as f64 / self.scale;
            let logical_h = self.size.height as f64 / self.scale;
            let canvas_w = if self.overlay_mode {
                logical_w
            } else {
                logical_w - WEB_WIDTH as f64
            };
            ((ox, oy), (canvas_w, logical_h))
        }

        fn report(&self) {
            let m = self.metrics.lock().unwrap();
            println!("================ SPIKE #0c — measurements ================");
            // G1.
            let n1 = m.g1_samples.len();
            if n1 == 0 {
                println!("[G1] no samples yet (press 'g' to run the 10s generator).");
            } else {
                let p50 = percentile_us(&m.g1_samples, 0.50);
                let p99 = percentile_us(&m.g1_samples, 0.99);
                println!(
                    "[G1] round-trip n={n1}  p50={:.1}µs ({:.3}ms)  p99={:.1}µs ({:.3}ms)  GATE p99<4ms → {}",
                    p50,
                    p50 / 1000.0,
                    p99,
                    p99 / 1000.0,
                    if p99 < 4000.0 { "PASS" } else { "FAIL" }
                );
            }
            // G4.
            let n4 = m.g4_intervals.len();
            if m.g4_call_count == 0 {
                println!("[G4] no calls yet (press 'i' to run the rAF fetch loop).");
            } else {
                let p50 = percentile_us(&m.g4_intervals, 0.50);
                let p99 = percentile_us(&m.g4_intervals, 0.99);
                // Drops: at 120 Hz the expected interval is ~8.33ms; count gaps > 2×.
                let drops = m
                    .g4_intervals
                    .iter()
                    .filter(|d| d.as_secs_f64() > 0.01666)
                    .count();
                println!(
                    "[G4] calls={} bytes={} intervals n={n4}  p50={:.1}µs  p99={:.1}µs  drops(>16.6ms)={drops}  GATE p99<2ms & 0 drops → {}",
                    m.g4_call_count,
                    m.g4_bytes_total,
                    p50,
                    p99,
                    if p99 < 2000.0 && drops == 0 { "PASS" } else { "FAIL" }
                );
            }
            println!("=========================================================");
        }
    }

    /// Build the CAMetalLayer bound to the window's NSView (MAIN thread only).
    /// The Skia/Metal context is NOT built here — it's constructed on the render
    /// thread (DirectContext is !Send). We set the layer's device here using a
    /// main-thread MTLDevice so the layer is fully configured before hand-off; the
    /// render thread creates its OWN device for the Skia context (a system default
    /// device is the same GPU, so the layer's device and the render device match).
    fn build_canvas_layer(window: &Window, drawable_size: (f64, f64)) -> Retained<CAMetalLayer> {
        let device = MTLCreateSystemDefaultDevice().expect("no Metal device");

        let layer = CAMetalLayer::new();
        layer.setDevice(Some(&device));
        layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
        layer.setPresentsWithTransaction(false);
        // Allow Skia blend modes (framebufferOnly must be false to read back).
        layer.setFramebufferOnly(false);
        layer.setDrawableSize(CGSize::new(drawable_size.0, drawable_size.1));

        let view_ptr = match window.window_handle().unwrap().as_raw() {
            raw_window_handle::RawWindowHandle::AppKit(appkit) => {
                appkit.ns_view.as_ptr() as *mut NSView
            }
            _ => panic!("expected an AppKit window handle"),
        };
        let view = unsafe { view_ptr.as_ref().unwrap() };
        view.setWantsLayer(true);
        view.setLayer(Some(&layer.clone().into_super()));

        layer
    }

    /// The off-main render thread entry point. Creates its OWN Metal device,
    /// command queue, and Skia DirectContext (DirectContext is !Send, so it must
    /// be built on the thread that uses it), then renders in a tight continuous
    /// loop into the shared CAMetalLayer's drawables — genuine off-main GPU+CPU
    /// load. Reads cursor X + drawable size from `shared` each frame.
    ///
    /// REAL cross-thread present path: `nextDrawable` is called off-main, the
    /// drawable's texture is wrapped as a Skia surface, drawn into, flushed, and
    /// presented via a command buffer. Each frame is wrapped in its own
    /// autoreleasepool (CA requires draining per-frame autoreleased objects).
    fn render_thread_main(send_layer: SendLayer, shared: Arc<RenderShared>) {
        let layer = send_layer.0;

        let device = MTLCreateSystemDefaultDevice().expect("render thread: no Metal device");
        let command_queue = device.newCommandQueue().expect("render thread: command queue");
        let backend = unsafe {
            mtl::BackendContext::new(
                Retained::as_ptr(&device) as mtl::Handle,
                Retained::as_ptr(&command_queue) as mtl::Handle,
            )
        };
        let mut skia =
            gpu::direct_contexts::make_metal(&backend, None).expect("render thread: make_metal");

        let start = Instant::now();
        let mut applied_size = *shared.drawable_size.lock().unwrap();
        layer.setDrawableSize(CGSize::new(applied_size.0, applied_size.1));

        loop {
            if shared.stop.load(Ordering::SeqCst) {
                break;
            }
            if shared.pause.load(Ordering::SeqCst) {
                // No GPU load while paused — yield so the main thread runs unloaded.
                std::thread::sleep(Duration::from_millis(4));
                continue;
            }

            // Apply any pending resize (render thread owns setDrawableSize).
            {
                let want = *shared.drawable_size.lock().unwrap();
                if want != applied_size {
                    applied_size = want;
                    layer.setDrawableSize(CGSize::new(want.0, want.1));
                }
            }

            let cursor_x = f32::from_bits(shared.cursor_x_bits.load(Ordering::Relaxed));
            let elapsed = start.elapsed().as_secs_f32();

            autoreleasepool(|_| {
                let Some(drawable) = layer.nextDrawable() else {
                    // Drawable pool exhausted this instant — skip the frame.
                    return;
                };
                let (dw, dh) = {
                    let s = layer.drawableSize();
                    (s.width as scalar, s.height as scalar)
                };

                let mut surface = {
                    let texture_info = unsafe {
                        mtl::TextureInfo::new(
                            Retained::as_ptr(&drawable.texture()) as mtl::Handle
                        )
                    };
                    let backend_rt =
                        backend_render_targets::make_mtl((dw as i32, dh as i32), &texture_info);
                    match gpu::surfaces::wrap_backend_render_target(
                        &mut skia,
                        &backend_rt,
                        SurfaceOrigin::TopLeft,
                        ColorType::BGRA8888,
                        None,
                        None,
                    ) {
                        Some(s) => s,
                        None => return,
                    }
                };

                draw_frame(surface.canvas(), dw, dh, cursor_x, elapsed);

                skia.flush_and_submit();
                drop(surface);

                let cmd = match command_queue.commandBuffer() {
                    Some(c) => c,
                    None => return,
                };
                let drawable: Retained<ProtocolObject<dyn objc2_metal::MTLDrawable>> =
                    (&drawable).into();
                cmd.presentDrawable(&drawable);
                cmd.commit();
            });
        }
    }

    /// Build the wry WebView as a child of the window for the web region.
    fn build_webview(
        window: &Window,
        bounds: WryRect,
        metrics: Arc<Mutex<Metrics>>,
        overlay: bool,
    ) -> WebView {
        let html = include_str!("../web/index.html");

        // G1 IPC handler — the page posts back the seq it received.
        let ipc_metrics = metrics.clone();
        let ipc_handler = move |req: Request<String>| {
            let body = req.body();
            // G4 — the page posts its own JS-measured per-call fetch round-trip
            // summary (the latency the delta transport actually experiences), which
            // the Rust-side inter-arrival metric can't capture (that only sees rAF
            // send cadence ~16.7ms @60Hz, not per-call IPC latency).
            if let Some(summary) = body.strip_prefix("G4|") {
                println!("[G4] JS per-call round-trip → {summary}");
                return;
            }
            if let Ok(seq) = body.trim().parse::<u64>() {
                let mut m = ipc_metrics.lock().unwrap();
                if let Some(t0) = m.g1_inflight.remove(&seq) {
                    let rtt = t0.elapsed();
                    m.g1_samples.push(rtt);
                }
            }
        };

        // G4 custom-protocol handler — the page POSTs Uint8Array deltas; we
        // measure inter-arrival + size, and answer with permissive CORS so the
        // page's native fetch() works against the custom scheme.
        let proto_metrics = metrics.clone();
        let proto_handler = move |_id: wry::WebViewId,
                                  req: Request<Vec<u8>>|
              -> Response<std::borrow::Cow<'static, [u8]>> {
            let now = Instant::now();
            let len = req.body().len() as u64;
            // OPTIONS preflight → empty 204 with CORS headers.
            let is_options = req.method() == wry::http::Method::OPTIONS;
            if !is_options {
                let mut m = proto_metrics.lock().unwrap();
                if let Some(prev) = m.g4_last_arrival {
                    m.g4_intervals.push(now.duration_since(prev));
                }
                m.g4_last_arrival = Some(now);
                m.g4_call_count += 1;
                m.g4_bytes_total += len;
            }
            Response::builder()
                .status(if is_options { 204 } else { 200 })
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::ACCESS_CONTROL_ALLOW_METHODS, "POST, GET, OPTIONS")
                .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
                .header(header::CONTENT_TYPE, "text/plain")
                .body(std::borrow::Cow::Owned(b"ok".to_vec()))
                .unwrap()
        };

        let builder = WebViewBuilder::new()
            .with_bounds(bounds)
            .with_transparent(overlay)
            .with_focused(true)
            .with_devtools(true)
            .with_html(html)
            .with_ipc_handler(ipc_handler)
            .with_custom_protocol("glz".into(), proto_handler);

        builder
            .build_as_child(window)
            .expect("build webview as child")
    }

    /// The Metal frame: vertical gradient + 3 rects + a moving rect whose X tracks
    /// the forwarded cursor (G1 visual feedback) and bobs with time.
    fn draw_frame(canvas: &skia_safe::Canvas, w: f32, h: f32, cursor_x: f32, t: f32) {
        canvas.clear(Color::WHITE);

        // Vertical gradient background.
        let mut bg = Paint::default();
        bg.set_anti_alias(true);
        bg.set_shader(skia_safe::gradient_shader::linear(
            (Point::new(0.0, 0.0), Point::new(0.0, h)),
            &[Color::from_rgb(40, 60, 120), Color::from_rgb(180, 60, 90)][..],
            None,
            TileMode::Clamp,
            None,
            None,
        ));
        canvas.draw_rect(SkRect::from_xywh(0.0, 0.0, w, h), &bg);

        // Three static rects.
        let colors = [
            Color4f::new(0.95, 0.85, 0.20, 1.0),
            Color4f::new(0.20, 0.80, 0.50, 1.0),
            Color4f::new(0.90, 0.30, 0.30, 1.0),
        ];
        let rect_w = w * 0.18;
        let rect_h = h * 0.25;
        let gap = w * 0.04;
        let total = rect_w * 3.0 + gap * 2.0;
        let start_x = (w - total) / 2.0;
        let y = h * 0.15;
        for (i, c) in colors.iter().enumerate() {
            let x = start_x + (rect_w + gap) * i as f32;
            let mut p = Paint::new(*c, None);
            p.set_anti_alias(true);
            canvas.draw_rect(SkRect::from_xywh(x, y, rect_w, rect_h), &p);
        }

        // Moving rect: X tracks the forwarded cursor; Y bobs with time.
        let mut mover = Paint::new(Color4f::new(1.0, 1.0, 1.0, 0.9), None);
        mover.set_anti_alias(true);
        let mw = 60.0_f32;
        let mh = 60.0_f32;
        let mx = (cursor_x - mw / 2.0).clamp(0.0, (w - mw).max(0.0));
        let my = h * 0.6 + (t * 2.0).sin() * h * 0.1;
        canvas.draw_rect(SkRect::from_xywh(mx, my, mw, mh), &mover);
    }

    fn print_keymap() {
        println!("================ native-hybrid-spike #0c ================");
        println!("LEFT = Skia-Metal canvas (rendered OFF-MAIN on a dedicated thread),");
        println!("RIGHT = WKWebView (wry). Render thread starts RUNNING (load ON).");
        println!("KEY MAP:");
        println!("  g  → G1: run 10s synthetic-motion generator (native→JS→native RTT)");
        println!("  i  → G4: run 10s rAF fetch('glz://ipc') delta loop");
        println!("  t  → G2: toggle transparent overlay vs side-by-side");
        println!("  n  → toggle OFF-MAIN render thread RUNNING/PAUSED (clears G1 samples)");
        println!("         RUNNING (default) = G1 under off-main render load → DECISIVE");
        println!("         PAUSED            = G1 with no render load → ~0.2ms baseline");
        println!("  r  → print accumulated G1 + G4 stats (p50/p99, drops)");
        println!("  Esc→ quit");
        println!("G3 (IME): click the contenteditable box in the page and type CJK/dead-keys/emoji.");
        println!("========================================================");
    }
}
