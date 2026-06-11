#![cfg(feature = "metal")]
// gradient_shader::linear is the simple deprecated-but-stable helper the upstream
// example uses; the replacement `gradient` module is a more verbose builder. Allow
// it so the clippy `-D warnings` gate stays clean (mirrors the example's allow).
#![allow(deprecated)]
//! Offscreen Metal golden-image harness.
//!
//! Renders a deterministic frame (vertical gradient + 3 rects) to an OFFSCREEN
//! Metal-backed surface (no window), encodes it to PNG, and compares against a
//! committed golden image. This is the automatable gate for native Metal.
//!
//! First run (or with UPDATE_GOLDEN=1, or if the golden file is missing): the
//! PNG is written to golden/metal_smoke.png and the test passes, so the baseline
//! can be generated then committed. Subsequent runs compare against it.

#[cfg(all(target_os = "macos", feature = "metal"))]
mod metal_golden {
    use std::path::PathBuf;

    use objc2::rc::Retained;
    use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

    use skia_safe::{
        gpu::{self, mtl, Budgeted, SurfaceOrigin},
        gradient_shader, AlphaType, Color, Color4f, ColorType, EncodedImageFormat, ImageInfo, Paint,
        Point, Rect, Surface, TileMode,
    };

    const SIZE: i32 = 256;

    /// Same frame content as the metal_window example, drawn at `SIZE`×`SIZE`.
    fn draw_frame(surface: &mut Surface) {
        let w = SIZE as f32;
        let h = SIZE as f32;
        let canvas = surface.canvas();

        canvas.clear(Color::WHITE);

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

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("metal_smoke.png")
    }

    #[test]
    fn golden_metal_smoke() {
        // Create a system-default Metal device + command queue. If unavailable
        // (e.g. a truly headless CI box with no GPU access), skip rather than
        // fail — the harness still proves it links/compiles.
        let Some(device) = MTLCreateSystemDefaultDevice() else {
            eprintln!(
                "golden_metal_smoke: no system-default Metal device available; \
                 skipping offscreen render (needs a GUI/GPU session)"
            );
            return;
        };
        let command_queue = device
            .newCommandQueue()
            .expect("unable to create command queue");

        let backend = unsafe {
            mtl::BackendContext::new(
                Retained::as_ptr(&device) as mtl::Handle,
                Retained::as_ptr(&command_queue) as mtl::Handle,
            )
        };
        let mut ctx = gpu::direct_contexts::make_metal(&backend, None)
            .expect("make_metal direct context");

        let image_info = ImageInfo::new(
            (SIZE, SIZE),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        let mut surface = gpu::surfaces::render_target(
            &mut ctx,
            Budgeted::Yes,
            &image_info,
            None,
            SurfaceOrigin::TopLeft,
            None,
            false,
            None,
        )
        .expect("offscreen metal render target");

        draw_frame(&mut surface);
        ctx.flush_and_submit();

        let image = surface.image_snapshot();
        // A GPU-backed image needs the DirectContext to read its pixels back for
        // encoding — passing None returns None (the deprecated no-context path).
        let png = image
            .encode(Some(&mut ctx), EncodedImageFormat::PNG, None)
            .expect("encode png");
        let png = png.as_bytes().to_vec();

        let path = golden_path();
        let update = std::env::var("UPDATE_GOLDEN").is_ok();
        if update || !path.exists() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("golden_metal_smoke: wrote baseline to {}", path.display());
            return;
        }

        let expected = std::fs::read(&path).expect("read golden");
        render_core::testing::assert_image_close(&png, &expected, 2, 0.01);
    }
}
