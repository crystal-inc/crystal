//! MEASUREMENT (not an assertion suite): what does baking a workspace-card
//! preview cost on the SAME render-core instance that is driving the editor?
//!
//! The preview design bakes through the editor's own instance rather than a
//! second one, which trades a whole offscreen renderer for a full-scene paint
//! plus an encode on the context that also paints the screen. That trade is
//! only sound if the bake fits comfortably inside the idle window it is
//! scheduled in — so this measures it against the real bench scenes.
//!
//! Run: cargo test --features metal --test preview_export_cost_metal -- --nocapture
//! Skipped (logged, not failed) on a box with no system-default Metal device,
//! like the other native tests here.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use render_core::render::engine::{RegionExportRequest, RenderState};
use render_core::render::{FrameType, InstantClock, Viewport};

/// The workspace-card preset.
const CARD_W: f32 = 960.0;
const CARD_H: f32 = 600.0;
/// A generous editor surface, so the scene is genuinely resident on screen.
const SURFACE_W: i32 = 1600;
const SURFACE_H: i32 = 1000;
const WARM_FRAMES: u32 = 8;
const SAMPLES: u32 = 10;

fn load_scene(scene: &str) -> Option<Vec<u8>> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/scenes")
        .join(format!("{scene}.delta.bin"));
    std::fs::read(&path).ok()
}

#[test]
fn preview_export_cost_on_the_live_instance() {
    let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
    else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };

    let viewport = Viewport {
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    let clock = InstantClock::default();
    // The editor always supplies one; `render` refuses to paint without it.
    state.set_background(0x00fa_fafa, 0x00e0_e0e0, 0);

    println!("scene,nodes_bytes,warm_frame_ms,export_p50_ms,export_min_ms,export_max_ms,encoded_kb");

    for scene in [
        "mixed-1k",
        "mixed-10k",
        "text-5k",
        "effects-2k",
        "rects-50k",
        "real-file",
        "heavy-mixed",
        "flat-100k",
    ] {
        let Some(bytes) = load_scene(scene) else {
            eprintln!("[skip] missing fixture: {scene}");
            continue;
        };
        let code = state.apply_deltas(&bytes);
        assert_eq!(code, 0, "{scene}: bulk delta rejected ({code})");

        // Warm exactly the way an editor session would: paint the scene until the
        // tile schedule drains, so glyph atlases and image textures are resident.
        let warm_start = Instant::now();
        for _ in 0..WARM_FRAMES {
            state.render(16.0, &clock);
        }
        let warm_ms = warm_start.elapsed().as_secs_f64() * 1000.0 / WARM_FRAMES as f64;

        let request = RegionExportRequest {
            viewport_x: CARD_W / 2.0,
            viewport_y: CARD_H / 2.0,
            scale: 0.25,
            width: CARD_W,
            height: CARD_H,
            dpr: 1.0,
            background_rgb: 0x00fa_fafa,
        };

        let mut samples = Vec::with_capacity(SAMPLES as usize);
        let mut encoded_len = 0usize;
        for _ in 0..SAMPLES {
            let started = Instant::now();
            // An unbounded budget, so the sample stays what this harness has always
            // measured: the WHOLE cost of one export. What the budget does to the
            // per-step STALL is a different measurement.
            state.export_region(request);
            while state.export_step(f64::INFINITY, &clock) == FrameType::Partial {}
            let encoded = state.take_export_bytes();
            samples.push(started.elapsed().as_secs_f64() * 1000.0);
            encoded_len = encoded.len();
        }
        assert!(encoded_len > 0, "{scene}: export produced no bytes");
        samples.sort_by(|a, b| a.partial_cmp(b).unwrap());

        println!(
            "{},{},{:.2},{:.2},{:.2},{:.2},{:.1}",
            scene,
            bytes.len(),
            warm_ms,
            samples[samples.len() / 2],
            samples[0],
            samples[samples.len() - 1],
            encoded_len as f64 / 1024.0,
        );
    }
}
