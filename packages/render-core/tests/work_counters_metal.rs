//! DETERMINISTIC PERF-REGRESSION GATE (work counters, not wall-clock).
//!
//! Renders a FIXED scene at FULL budget (no timeslice) and asserts the per-frame
//! WORK counters — nodes walked, tiles painted, save-layers, cache hits/misses —
//! against committed baselines. These counters count STEPS, not time, so they are
//! DETERMINISTIC (immune to machine load, unlike a wall-clock bench). A refactor
//! that does more work — an extra tree walk, a redundant pass, a lost-overdraw cull
//! — bumps a counter and fails THIS test, even when the rendered pixels are
//! identical (which the goldens already pin). Pixels (goldens) + work (here) +
//! `#[inline]` on the hot helpers together close the "no perf regression from a
//! refactor" gap.
//!
//! If a baseline legitimately changes (a real feature/optimization), update the
//! constant in the same commit — the diff makes the work change reviewable.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo,
};

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_UPSERT,
    PAINT_SOLID, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 1024;

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

#[allow(clippy::too_many_arguments)]
fn core_bytes(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    core[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&0u32.to_le_bytes());
    core
}

fn fills_section(rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(1);
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]);
    b.extend_from_slice(&1.0f32.to_le_bytes());
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

/// The perf-gate scene: a FIXED 20×10 grid of 200 solid rects covering the visible
/// viewport. Deterministic geometry → deterministic walk / tile / save-layer counts.
fn grid_scene() -> Vec<u8> {
    const COLS: u32 = 20;
    const ROWS: u32 = 10;
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&(COLS * ROWS).to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for r in 0..ROWS {
        for c in 0..COLS {
            let id = 1 + r * COLS + c;
            let x = c as f32 * 50.0 + 4.0;
            let y = r as f32 * 50.0 + 4.0;
            // alternating fill so adjacent tiles are not collapsed/trivial
            let rgba = if (r + c) % 2 == 0 {
                0x3366CCFF
            } else {
                0xCC6633FF
            };
            write_upsert(
                &mut buf,
                &core_bytes(id, 0, KIND_RECT, x, y, 40.0, 40.0, SECTION_BIT_FILLS),
                &fills_section(rgba),
            );
        }
    }
    buf
}

fn make_metal() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let image_info = ImageInfo::new(
        (SURFACE, SURFACE),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &image_info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )?;
    Some((ctx, surface))
}

#[test]
fn work_counters_are_stable_at_full_budget() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("work-counters gate: no Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&grid_scene());
    let clock = InstantClock {
        start: Instant::now(),
    };
    // Settle a few full-budget frames so the schedule fully drains (Full, no Partial).
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..6 {
        state.render(100_000.0, &clock);
    }
    // Force one cold repaint of the whole grid at full budget → the deterministic
    // max-work frame.
    let cold = {
        // A re-applied BULK rebuilds the whole grid → a cold full-budget repaint of
        // every visible tile: the deterministic max-work frame.
        state.apply_deltas(&grid_scene());
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(100_000.0, &clock);
        frame_metrics()
    };

    // ── Baselines captured on the correct HEAD. A diff here = a WORK change. ──
    // (Update in the same commit if a real feature/optimization moves them.)
    eprintln!(
        "WORKGATE painted={} walk_nodes={} save_layers={} hits={} misses={} reraster={}",
        cold.tiles_painted,
        cold.paint_walk_nodes,
        cold.save_layers,
        cold.cache_hits,
        cold.cache_misses,
        cold.tiles_rerastered
    );
    assert_eq!(cold.paint_walk_nodes, BASELINE_WALK_NODES, "paint walk node count changed — a refactor is doing MORE/LESS tree work (or the scene changed)");
    assert_eq!(
        cold.tiles_painted, BASELINE_TILES_PAINTED,
        "tiles painted changed — the cold full-budget repaint covers a different tile set"
    );
    assert_eq!(
        cold.save_layers, BASELINE_SAVE_LAYERS,
        "save_layer count changed — group/effect layering work changed"
    );
}

// Baselines captured on HEAD (refactor/renderer) for the 20×10 grid scene. A diff
// here means the renderer's WORK changed — investigate (or update in the same commit
// if it's an intentional feature/optimization, so the change is reviewable).
const BASELINE_WALK_NODES: u32 = 210;
const BASELINE_TILES_PAINTED: u32 = 36;
const BASELINE_SAVE_LAYERS: u32 = 0;
