// On-screen proof of the native driver: a winit window whose CAMetalLayer is
// driven by a `RenderHost` render thread through the tile pipeline (NOT the old
// inline `draw_reference_frame` gradient). The window shows the shared tiny
// scene (an amber rect on a plain background); moving the cursor translates the
// rect via the `set_modifier` channel; resize + Esc-to-quit exercise the rest of
// the host surface.
//
// This is the exact `FrameTarget` (LayerTarget) the Tauri shell reuses in Phase
// 3. Build proves native Metal links; the interactive run is the visual gate.
#![allow(deprecated)]

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("This example is only supported on macos")
}

#[cfg(all(target_os = "macos", not(feature = "metal")))]
fn main() {
    println!("To run this example, invoke cargo with --features \"metal\".")
}

#[cfg(all(target_os = "macos", feature = "metal"))]
fn main() {
    use objc2::rc::autoreleasepool;

    use winit::{
        application::ApplicationHandler,
        event::{ElementState, KeyEvent, WindowEvent},
        event_loop::{ActiveEventLoop, EventLoop},
        keyboard::{Key, NamedKey},
        window::WindowId,
    };

    use render_core::native_api::RenderHost;

    let event_loop = EventLoop::new().expect("Failed to create event loop");

    struct Application {
        // The window must outlive the host (dropping it tears down the surface).
        window: Option<winit::window::Window>,
        host: Option<RenderHost>,
        /// The tiny-scene rect id — the `set_modifier` target for cursor-follow.
        rect_id: u32,
        /// Device-pixel ratio (viewport dpr); world = device / dpr at scale 1.
        dpr: f32,
    }

    let mut application = Application {
        window: None,
        host: None,
        rect_id: 0,
        dpr: 1.0,
    };

    impl Application {
        /// Stop + join the render thread (idempotent). Called on close / Esc.
        fn stop(&mut self) {
            if let Some(host) = self.host.as_mut() {
                host.shutdown();
            }
        }
    }

    impl ApplicationHandler for Application {
        fn resumed(&mut self, event_loop: &ActiveEventLoop) {
            assert!(self.window.is_none());
            let (window, host, rect_id, dpr) = window::spawn(event_loop);
            self.window = Some(window);
            self.host = Some(host);
            self.rect_id = rect_id;
            self.dpr = dpr;
        }

        fn window_event(
            &mut self,
            event_loop: &ActiveEventLoop,
            _window_id: WindowId,
            event: WindowEvent,
        ) {
            match event {
                WindowEvent::CloseRequested => {
                    self.stop();
                    event_loop.exit();
                }
                WindowEvent::KeyboardInput {
                    event:
                        KeyEvent {
                            logical_key: Key::Named(NamedKey::Escape),
                            state: ElementState::Pressed,
                            ..
                        },
                    ..
                } => {
                    self.stop();
                    event_loop.exit();
                }
                WindowEvent::Resized(size) => {
                    let (w, h) = (size.width as i32, size.height as i32);
                    if let Some(host) = self.host.as_ref() {
                        // The render thread's `resize` closure owns `setDrawableSize`
                        // (kept in lockstep with the screen surface — see LayerTarget),
                        // so the main thread only forwards the new size + viewport.
                        let _ = host.resize_surface(w, h);
                        let _ = host.set_viewport(0.0, 0.0, 1.0, w as f32, h as f32, self.dpr);
                    }
                }
                WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
                    self.dpr = scale_factor as f32;
                }
                WindowEvent::CursorMoved { position, .. } => {
                    // `position` is physical (device) px; world = device / dpr at
                    // scale 1. Center the 80×60 rect (base origin 10,10) on the
                    // cursor via a translation modifier — the visual modifier proof.
                    if let Some(host) = self.host.as_ref() {
                        let wx = position.x as f32 / self.dpr;
                        let wy = position.y as f32 / self.dpr;
                        let tx = wx - 10.0 - 40.0;
                        let ty = wy - 10.0 - 30.0;
                        let _ = host.set_modifier(self.rect_id, tx, ty);
                    }
                }
                _ => (),
            }
        }
    }

    // As of winit 0.30.0, this is crashing on exit:
    // https://github.com/rust-windowing/winit/issues/3668
    autoreleasepool(|_| {
        event_loop.run_app(&mut application).expect("run() failed");
    });
}

#[cfg(all(target_os = "macos", feature = "metal"))]
mod window {
    use objc2::runtime::ProtocolObject;
    use objc2_app_kit::NSView;
    use objc2_core_foundation::CGSize;
    use objc2_metal::{MTLCommandQueue, MTLPixelFormat};
    use objc2_quartz_core::CAMetalLayer;

    use render_core::native_api::{
        BuiltTarget, HostConfig, RenderDrivePolicy, RenderHost, ResizeFn,
    };
    use render_core::platform::metal::{make_context, offscreen_surface, LayerTarget, SendLayer};
    use render_core::render::Viewport;
    use render_core::testing::tiny_scene_delta_v2;

    use winit::{
        dpi::{LogicalSize, Size},
        event_loop::ActiveEventLoop,
        raw_window_handle::HasWindowHandle,
        window::{Window, WindowAttributes},
    };

    /// Build the window + CAMetalLayer (main thread), spawn the `RenderHost` whose
    /// builder wires a `LayerTarget` over that layer (render thread), then seed the
    /// tiny scene. Returns `(window, host, rect_id, dpr)`.
    pub fn spawn(event_loop: &ActiveEventLoop) -> (Window, RenderHost, u32, f32) {
        let logical = LogicalSize::new(800, 600);
        let mut attrs = WindowAttributes::default();
        attrs.inner_size = Some(Size::new(logical));
        attrs.title = "render-core · RenderHost (Metal)".to_string();

        let window = event_loop
            .create_window(attrs)
            .expect("Failed to create Window");

        // Device (physical) pixels + dpr — the viewport works in device px, so the
        // drawable, the screen surface, and the viewport all use these.
        let dpr = window.scale_factor() as f32;
        let phys = window.inner_size();
        let dev_w = phys.width as i32;
        let dev_h = phys.height as i32;

        // Create + attach the CAMetalLayer on the MAIN thread (NSView is
        // main-thread-owned). Its device is set later ON THE RENDER THREAD so the
        // layer, the Skia context, and the present queue all share one MTLDevice.
        let layer = {
            let layer = CAMetalLayer::new();
            layer.setPixelFormat(MTLPixelFormat::BGRA8Unorm);
            layer.setPresentsWithTransaction(false);
            // Lets Skia's blend modes work (framebuffer is not write-only).
            layer.setFramebufferOnly(false);
            layer.setDrawableSize(CGSize::new(dev_w as f64, dev_h as f64));

            let view_ptr = match window.window_handle().unwrap().as_raw() {
                raw_window_handle::RawWindowHandle::AppKit(appkit) => {
                    appkit.ns_view.as_ptr() as *mut NSView
                }
                _ => panic!("Wrong window handle type"),
            };
            let view = unsafe { view_ptr.as_ref().unwrap() };
            view.setWantsLayer(true);
            view.setLayer(Some(&layer.clone().into_super()));
            layer
        };

        // SAFETY: after this move the example keeps no Rust-side raw alias; AppKit
        // retains the attached layer for main-thread geometry, while the builder
        // below limits explicit render-thread access to Metal device/drawables.
        let send_layer = unsafe { SendLayer::new_unchecked(layer) };

        let host = RenderHost::spawn(
            move || {
                // Capture the WHOLE wrapper so only the audited boundary crosses
                // into this render-thread builder.
                let send_layer = send_layer;
                // Build the GPU context ON the render thread (DirectContext !Send).
                let metal = make_context()?;
                // SAFETY: this builder is the promised render-thread role and
                // uses the layer only for Metal device/drawable operations.
                let layer = unsafe { send_layer.into_raw_unchecked() };
                // Unify devices: the layer draws with the SAME device Skia renders
                // with (and the queue presents on).
                layer.setDevice(Some(&metal.device));
                let mut skia = metal.skia;

                // Initial screen = a device-size offscreen placeholder; the first
                // `begin_frame` swaps a real drawable in over it.
                let screen = offscreen_surface(&mut skia, dev_w, dev_h)?;

                // The `resize` closure runs ON the render thread inside
                // `resize_screen`, so it owns `setDrawableSize` — keeping the CA
                // drawable size in lockstep with the rebuilt screen surface.
                // Main-thread window geometry can still update layer bounds;
                // `LayerTarget` rejects any transient drawable-size mismatch.
                let resize_layer: objc2::rc::Retained<CAMetalLayer> = layer.clone();
                let resize: ResizeFn = Box::new(move |ctx, w, h| {
                    resize_layer.setDrawableSize(CGSize::new(w as f64, h as f64));
                    offscreen_surface(ctx, w, h)
                });

                let queue: objc2::rc::Retained<ProtocolObject<dyn MTLCommandQueue>> = metal.queue;
                // SAFETY: this retained handle remains on the same render thread
                // and `LayerTarget` limits it to drawable/device operations.
                let target_layer = unsafe { SendLayer::new_unchecked(layer) };
                let target = Box::new(LayerTarget::new(target_layer, queue));

                Some(BuiltTarget {
                    ctx: skia,
                    screen,
                    target,
                    resize,
                })
            },
            HostConfig {
                viewport: Viewport {
                    scale: 1.0,
                    dpr,
                    surface_w: dev_w as f32,
                    surface_h: dev_h as f32,
                    ..Default::default()
                },
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .expect("spawn render host (needs a Metal GPU + GUI session)");

        // Seed the scene: a plain dark background + the shared tiny amber rect,
        // then a viewport push to trigger the first render.
        let (delta, rect_id) = tiny_scene_delta_v2();
        let _ = host.set_background(0x1F2430, 0x2A2F3A, 1 /* plain */);
        let _ = host.apply_deltas(delta);
        let _ = host.set_viewport(0.0, 0.0, 1.0, dev_w as f32, dev_h as f32, dpr);

        (window, host, rect_id, dpr)
    }
}
