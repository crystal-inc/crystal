// Ported 1:1 from the upstream skia-safe metal-window example
// (skia-safe-0.97.2/examples/metal-window/main.rs), with the frame content
// simplified to a gradient + 3 rects (no text — text is phase 5).
//
// This example must COMPILE (proves native Metal links); it is NOT meant to be
// run headlessly (it opens an interactive window + blocks an event loop).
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
    use objc2::{
        rc::{autoreleasepool, Retained},
        runtime::ProtocolObject,
    };
    use objc2_core_foundation::CGSize;
    use objc2_metal::{MTLCommandBuffer, MTLCommandQueue};
    use objc2_quartz_core::CAMetalDrawable;

    use winit::{
        application::ApplicationHandler,
        event::WindowEvent,
        event_loop::{ActiveEventLoop, EventLoop},
        window::WindowId,
    };

    use skia_safe::{
        gpu::{self, backend_render_targets, mtl, SurfaceOrigin},
        scalar, ColorType,
    };

    let event_loop = EventLoop::new().expect("Failed to create event loop");

    struct Application {
        context: Option<window::Context>,
    }

    let mut application = Application { context: None };

    impl ApplicationHandler for Application {
        fn resumed(&mut self, event_loop: &ActiveEventLoop) {
            assert!(self.context.is_none());
            self.context = Some(window::Context::new(event_loop))
        }

        fn window_event(
            &mut self,
            event_loop: &ActiveEventLoop,
            _window_id: WindowId,
            event: WindowEvent,
        ) {
            let context = &mut self.context.as_mut().unwrap();
            match event {
                WindowEvent::CloseRequested => event_loop.exit(),
                WindowEvent::Resized(size) => {
                    context
                        .metal_layer
                        .setDrawableSize(CGSize::new(size.width as f64, size.height as f64));
                    context.window.request_redraw()
                }
                WindowEvent::RedrawRequested => {
                    if let Some(drawable) = context.metal_layer.nextDrawable() {
                        let (drawable_width, drawable_height) = {
                            let size = context.metal_layer.drawableSize();
                            (size.width as scalar, size.height as scalar)
                        };

                        let mut surface = {
                            let texture_info = unsafe {
                                mtl::TextureInfo::new(
                                    Retained::as_ptr(&drawable.texture()) as mtl::Handle
                                )
                            };

                            let backend_render_target = backend_render_targets::make_mtl(
                                (drawable_width as i32, drawable_height as i32),
                                &texture_info,
                            );

                            gpu::surfaces::wrap_backend_render_target(
                                &mut context.skia,
                                &backend_render_target,
                                SurfaceOrigin::TopLeft,
                                ColorType::BGRA8888,
                                None,
                                None,
                            )
                            .unwrap()
                        };

                        window::draw(surface.canvas());

                        context.skia.flush_and_submit();
                        drop(surface);

                        let command_buffer = context
                            .command_queue
                            .commandBuffer()
                            .expect("unable to get command buffer");

                        let drawable: Retained<ProtocolObject<dyn objc2_metal::MTLDrawable>> =
                            (&drawable).into();
                        command_buffer.presentDrawable(&drawable);
                        command_buffer.commit();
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
    })
}

#[cfg(all(target_os = "macos", feature = "metal"))]
mod window {
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_core_foundation::CGSize;
    use objc2_metal::{MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice};
    use objc2_quartz_core::CAMetalLayer;

    use objc2_app_kit::NSView;

    use skia_safe::{
        gpu::{self, mtl, DirectContext},
        Canvas,
    };
    use winit::{
        dpi::{LogicalSize, Size},
        event_loop::ActiveEventLoop,
        raw_window_handle::HasWindowHandle,
        window::{Window, WindowAttributes},
    };

    pub struct Context {
        pub window: Window,
        pub metal_layer: Retained<CAMetalLayer>,
        pub command_queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
        pub skia: DirectContext,
    }

    impl Context {
        pub fn new(event_loop: &ActiveEventLoop) -> Self {
            let size = LogicalSize::new(800, 600);
            let mut window_attributes = WindowAttributes::default();
            window_attributes.inner_size = Some(Size::new(size));
            window_attributes.title = "Skia Metal Winit Example".to_string();

            let window = event_loop
                .create_window(window_attributes)
                .expect("Failed to create Window");

            let device = MTLCreateSystemDefaultDevice().expect("no device found");

            let metal_layer = {
                let layer = CAMetalLayer::new();
                layer.setDevice(Some(&device));
                layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
                layer.setPresentsWithTransaction(false);
                // Disabling this option allows Skia's Blend Mode to work.
                // More about: https://developer.apple.com/documentation/quartzcore/cametallayer/1478168-framebufferonly
                layer.setFramebufferOnly(false);
                layer.setDrawableSize(CGSize::new(size.width as f64, size.height as f64));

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

            let command_queue = device
                .newCommandQueue()
                .expect("unable to get command queue");

            let backend = unsafe {
                mtl::BackendContext::new(
                    Retained::as_ptr(&device) as mtl::Handle,
                    Retained::as_ptr(&command_queue) as mtl::Handle,
                )
            };

            let skia_context = gpu::direct_contexts::make_metal(&backend, None).unwrap();

            Self {
                window,
                metal_layer,
                command_queue,
                skia: skia_context,
            }
        }
    }

    /// Renders a vertical gradient background plus 3 rects — the same frame
    /// content concept as the golden_metal offscreen test (no text).
    pub fn draw(canvas: &Canvas) {
        crate::render_core_frame(canvas, 800.0, 600.0);
    }
}

// Shared, GPU-independent drawing routine: a vertical gradient background plus
// 3 colored rects. The offscreen golden test draws the SAME content at 256×256
// so the example and the test exercise one frame description.
#[cfg(all(target_os = "macos", feature = "metal"))]
fn render_core_frame(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    use skia_safe::{gradient_shader, Color, Color4f, Paint, Point, Rect, TileMode};

    canvas.clear(Color::WHITE);

    // Vertical gradient background.
    let mut bg = Paint::default();
    bg.set_anti_alias(true);
    bg.set_shader(gradient_shader::linear(
        (Point::new(0.0, 0.0), Point::new(0.0, h)),
        &[Color::from_rgb(40, 60, 120), Color::from_rgb(180, 60, 90)][..],
        None,
        TileMode::Clamp,
        None,
        None,
    ));
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, w, h), &bg);

    // Three solid rects laid out across the canvas.
    let colors = [
        Color4f::new(0.95, 0.85, 0.20, 1.0),
        Color4f::new(0.20, 0.80, 0.50, 1.0),
        Color4f::new(0.90, 0.30, 0.30, 1.0),
    ];
    let rect_w = w * 0.20;
    let rect_h = h * 0.30;
    let gap = w * 0.05;
    let total = rect_w * 3.0 + gap * 2.0;
    let start_x = (w - total) / 2.0;
    let y = (h - rect_h) / 2.0;
    for (i, c) in colors.iter().enumerate() {
        let x = start_x + (rect_w + gap) * i as f32;
        let mut paint = Paint::new(*c, None);
        paint.set_anti_alias(true);
        canvas.draw_rect(Rect::from_xywh(x, y, rect_w, rect_h), &paint);
    }
}
