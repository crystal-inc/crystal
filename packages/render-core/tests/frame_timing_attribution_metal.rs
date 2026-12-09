//! FRAME-TIMING ATTRIBUTION GATE.
//!
//! `total_frame_us` has always been a wall-to-wall bracket around `render()`, while
//! the per-pass timers covered only some of the steps inside it. The difference was
//! an UNNAMED residual: a frame could spend most of its time in a step nobody timed
//! and no counter would say so. `unattributed_frame_us` names that leftover.
//!
//! This test renders a real scene through the Metal host and asserts two things:
//!
//! 1. **The identity holds** — `unattributed = total − Σ(passes)`, saturating.
//!    Deterministic: it is arithmetic over whatever the clock reported, so it never
//!    depends on how fast the machine is.
//! 2. **The residual is SMALL on a normal frame** — the pass list now explains the
//!    bulk of the frame. This is the only wall-clock claim here and it is bounded
//!    generously, because the point is to catch "the passes explain a third of the
//!    frame", not to police a few hundred microseconds of jitter.
//!
//! If (2) starts failing, the finding is real and the fix is a new pass timer, not a
//! looser bound.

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
use render_core::metrics::{frame_metrics, FrameMetrics};
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 1024;

/// The share of a frame the pass list is allowed to leave unexplained before this
/// gate calls the pass list incomplete. Deliberately generous — the passes bracket
/// contiguous regions but the glue between them (schedule build, LOD update, the
/// fast-mode latches) is genuinely untimed, and on a cheap frame that glue is a
/// meaningful fraction of a very small number.
const MAX_UNATTRIBUTED_FRACTION: f64 = 0.40;

/// Frames cheaper than this are excluded from the fraction check: at a few hundred
/// microseconds, clock granularity alone moves the ratio by tens of percent and the
/// reading says nothing about attribution.
const FRACTION_CHECK_FLOOR_US: u32 = 2_000;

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

/// A fixed 20×10 grid of solid rects covering the viewport — enough painting that a
/// cold frame costs real milliseconds, so the fraction check reads a meaningful
/// number rather than clock noise.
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

fn report(label: &str, m: &FrameMetrics) {
    eprintln!(
        "TIMING[{label}] total={} attributed={} unattributed={} | reindex={} decode={} instance={} text={} override_text={} tile_paint={} phantom={} blit_visible={} blit_chrome={} flush={} asset_upgrade={} housekeeping={} eviction={} staleness={}",
        m.total_frame_us,
        m.attributed_pass_us(),
        m.unattributed_frame_us,
        m.reindex_us,
        m.decode_us,
        m.instance_snapshot_us,
        m.text_layout_us,
        m.override_text_us,
        m.tile_paint_us,
        m.phantom_us,
        m.blit_visible_us,
        m.blit_chrome_us,
        m.flush_submit_us,
        m.asset_upgrade_us,
        m.housekeeping_us,
        m.eviction_us,
        m.staleness_us,
    );
}

/// The residual identity holds on every frame, and the pass list explains most of a
/// real frame's time — both on the cold repaint (paint-dominated) and on the settled
/// frame that follows it (blit-dominated).
#[test]
fn per_pass_timers_account_for_the_frame() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("frame-timing attribution gate: no Metal device — skipping");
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
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..6 {
        state.render(100_000.0, &clock);
    }

    // COLD: re-apply the bulk so the whole visible grid re-bakes at full budget —
    // the expensive frame, dominated by `tile_paint_us`.
    state.apply_deltas(&grid_scene());
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(100_000.0, &clock);
    let cold = frame_metrics();

    // SETTLED: nothing changed, so the schedule is empty and the frame is a pure
    // compose — the cheap frame, where the post-frame housekeeping and diagnostic
    // sweeps are the largest share of a small total.
    state.render(100_000.0, &clock);
    let settled = frame_metrics();

    report("cold", &cold);
    report("settled", &settled);

    for (label, m) in [("cold", &cold), ("settled", &settled)] {
        assert_eq!(
            m.unattributed_frame_us,
            m.compute_unattributed_frame_us(),
            "{label}: the stamped residual must equal total − Σ(passes)",
        );
        assert!(
            m.attributed_pass_us() <= m.total_frame_us.saturating_add(500),
            "{label}: passes sum to {} µs but the whole frame was {} µs — a pass is \
             being double-counted (a nested bracket, or one field written twice)",
            m.attributed_pass_us(),
            m.total_frame_us,
        );
        if m.total_frame_us >= FRACTION_CHECK_FLOOR_US {
            let fraction = m.unattributed_frame_us as f64 / m.total_frame_us as f64;
            assert!(
                fraction <= MAX_UNATTRIBUTED_FRACTION,
                "{label}: {:.1}% of a {} µs frame is unattributed ({} µs) — the pass \
                 list is incomplete; add a timer for the missing step rather than \
                 raising this bound",
                fraction * 100.0,
                m.total_frame_us,
                m.unattributed_frame_us,
            );
        }
    }
}
