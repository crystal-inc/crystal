//! MEASUREMENT (ignored by default): frame cost while an agent streams large
//! incremental deltas into the page the camera is panning over.
//!
//! A page of cards (frames with a drop shadow, a filled body and text) is
//! seeded and settled. Then every frame applies one incremental delta that
//! either adds `AGENT_BATCH` new cards inside the view or rewrites the fills of
//! that many existing ones, the camera pans, and one budgeted frame renders.
//! Apply time, render wall time and the frame's own phase attribution are
//! recorded per frame.
//!
//! Run:
//!   cargo test --release --features metal --test agent_write_stall_metal -- --ignored --nocapture
//! `AGENT_SEED=n` seeded cards (default 1200), `AGENT_SCALE=s` camera zoom,
//! `AGENT_BATCH=n` cards per delta (default 200), `AGENT_MODE=edit` rewrites
//! existing cards instead of adding new ones, `AGENT_MODE=stack` piles the new
//! cards onto the ones on screen, `AGENT_FRAMES=1` prints every frame.
//! `AGENT_BLUR=1` gives every 50th seeded card's body a layer blur, so the
//! page in view carries a bleed margin.
#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
use skia_safe::gpu::{self, mtl};

use render_core::delta::generated_layout_v2::*;
use render_core::metrics::frame_metrics;
use render_core::platform::metal::layer_screen_surface;
use render_core::render::InstantClock;
use render_core::render::{FrameType, RenderState, Viewport};
use render_core::testing::delta::{
    core_bytes, effects_section_one_shadow, header, solid_fills, solid_text_section, write_upsert,
};

const SURFACE_W: i32 = 2880;
const SURFACE_H: i32 = 1800;
const DPR: f32 = 2.0;
const BUDGET_MS: f64 = 16.0;
const ROOT: u32 = 2;
const COLS: u32 = 12;
const CARD_W: f32 = 220.;
const CARD_H: f32 = 160.;
const GAP: f32 = 24.;
fn stream_frames() -> u32 {
    std::env::var("AGENT_STREAM")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(30)
}

fn blur() -> Vec<u8> {
    let mut b = 1u16.to_le_bytes().to_vec();
    b.extend_from_slice(&[EFFECT_BLUR, 1, BLEND_NORMAL, 0]);
    b.extend_from_slice(&0u32.to_le_bytes());
    for v in [0f32, 0., 8., 0.] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    b
}

/// A delta of `records` complete records already written into `body`.
fn with_header(records: u32, body: Vec<u8>, bulk: bool) -> Vec<u8> {
    let mut b = header(records, if bulk { HEADER_FLAG_BULK } else { 0 });
    b.extend(body);
    b
}

fn card_xy(i: u32) -> (f32, f32) {
    (
        40. + (i % COLS) as f32 * (CARD_W + GAP),
        40. + (i / COLS) as f32 * (CARD_H + GAP),
    )
}

/// Card `i` occupies ids `10 + 4i ..`: frame, body, title, copy.
fn card(buf: &mut Vec<u8>, i: u32, slot: u32, rgba: u32) -> u32 {
    let id = 10 + 4 * i;
    let (x, y) = card_xy(slot);
    let mut frame = solid_fills(0xffffffff);
    frame.extend(effects_section_one_shadow(
        0x00000040,
        0.,
        8.,
        20.,
        0.,
        BLEND_NORMAL,
    ));
    write_upsert(
        buf,
        &core_bytes(
            id,
            ROOT,
            KIND_FRAME,
            x,
            y,
            CARD_W,
            CARD_H,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
        ),
        &frame,
    );
    let blurred = i.is_multiple_of(50) && i < seed_cards() && std::env::var("AGENT_BLUR").is_ok();
    let mut body = solid_fills(rgba);
    let mut body_mask = SECTION_BIT_FILLS;
    if blurred {
        body.extend(blur());
        body_mask |= SECTION_BIT_EFFECTS;
    }
    write_upsert(
        buf,
        &core_bytes(
            id + 1,
            id,
            KIND_RECT,
            12.,
            12.,
            CARD_W - 24.,
            70.,
            body_mask,
        ),
        &body,
    );
    write_upsert(
        buf,
        &core_bytes(
            id + 2,
            id,
            KIND_TEXT,
            12.,
            92.,
            CARD_W - 24.,
            24.,
            SECTION_BIT_TEXT,
        ),
        &solid_text_section("Quarterly harbour report", 1, 16., 0x202024ff, 1),
    );
    write_upsert(
        buf,
        &core_bytes(
            id + 3,
            id,
            KIND_TEXT,
            12.,
            118.,
            CARD_W - 24.,
            36.,
            SECTION_BIT_TEXT,
        ),
        &solid_text_section(
            "Tide tables, ferry times and a short walk to every trailhead.",
            1,
            12.,
            0x55555aff,
            1,
        ),
    );
    4
}

fn edit(buf: &mut Vec<u8>, i: u32, rgba: u32) -> u32 {
    let id = 10 + 4 * i;
    write_upsert(
        buf,
        &core_bytes(
            id + 1,
            id,
            KIND_RECT,
            12.,
            12.,
            CARD_W - 24.,
            70.,
            SECTION_BIT_FILLS,
        ),
        &solid_fills(rgba),
    );
    1
}

fn seed_cards() -> u32 {
    std::env::var("AGENT_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1200)
}

fn camera_scale() -> f32 {
    std::env::var("AGENT_SCALE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1.)
}

fn seed() -> Vec<u8> {
    let seed_cards = seed_cards();
    let mut body = Vec::new();
    let page_h = 40. + (seed_cards * 2 / COLS + 2) as f32 * (CARD_H + GAP);
    write_upsert(
        &mut body,
        &core_bytes(
            ROOT,
            0,
            KIND_FRAME,
            0.,
            0.,
            40. + COLS as f32 * (CARD_W + GAP),
            page_h,
            SECTION_BIT_FILLS,
        ),
        &solid_fills(0xf4f4f6ff),
    );
    let mut count = 1;
    for i in 0..seed_cards {
        count += card(&mut body, i, i, 0x6a8dffff);
    }
    with_header(count, body, true)
}

fn make_state() -> Option<RenderState> {
    let device = MTLCreateSystemDefaultDevice()?;
    let queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, &gpu::ContextOptions::new())?;
    let surface = layer_screen_surface(&mut ctx, SURFACE_W, SURFACE_H)?;
    let vp = Viewport {
        scale: 1.,
        dpr: DPR,
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, surface, vp);
    render_core::testing::configure_test_background(&mut state);
    state.register_font(
        1,
        1,
        include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        0,
    );
    Some(state)
}

fn ms(us: u32) -> f64 {
    us as f64 / 1000.
}

fn percentile(v: &[f64], p: f64) -> f64 {
    let mut s = v.to_vec();
    s.sort_by(f64::total_cmp);
    s.get(((s.len() as f64 - 1.) * p).round() as usize)
        .copied()
        .unwrap_or(0.)
}

#[test]
#[ignore = "measurement"]
fn agent_stream_while_panning_frame_costs() {
    let Some(mut state) = make_state() else {
        eprintln!("no Metal device: skipping");
        return;
    };
    let clock = InstantClock::new();
    let batch: u32 = std::env::var("AGENT_BATCH")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(200);
    let editing = std::env::var("AGENT_MODE").is_ok_and(|m| m == "edit");
    // Stack every new card over the cards already on screen.
    let stacking = std::env::var("AGENT_MODE").is_ok_and(|m| m == "stack");
    let (w, h) = (SURFACE_W as f32 / DPR, SURFACE_H as f32 / DPR);
    let scale = camera_scale();
    state.set_viewport(0., 0., scale, w * DPR, h * DPR, DPR);
    assert_eq!(state.apply_deltas(&seed()), 0);
    for _ in 0..600 {
        if state.render(BUDGET_MS, &clock) == FrameType::Full {
            break;
        }
    }

    // The seeded page ends mid-screen, where the new content arrives.
    let camera_top = -(card_xy(seed_cards()).1 - h / 2. / scale);
    let mut rows = Vec::new();
    let mut next = seed_cards();
    for frame in 0..stream_frames() + 120 {
        let streaming = frame < stream_frames();
        if streaming {
            let mut body = Vec::new();
            let mut count = 0;
            for k in 0..batch {
                count += if editing {
                    // Rewrite cards that are on screen around the camera.
                    let i = (frame * 7 + k) % (COLS * 8);
                    edit(
                        &mut body,
                        i + (frame / 4) * COLS,
                        0x6a8dff00 | (frame * 3 + k) & 0xff,
                    )
                } else {
                    // New cards continue the page below the seeded ones,
                    // where the camera is looking.
                    next += 1;
                    let slot = if stacking {
                        (frame / 4) * COLS + k % (COLS * 8)
                    } else {
                        next
                    };
                    card(&mut body, next, slot, 0xff8d6aff)
                };
            }
            let t = Instant::now();
            assert_eq!(state.apply_deltas(&with_header(count, body, false)), 0);
            rows.push((
                frame,
                true,
                t.elapsed().as_secs_f64() * 1000.,
                0.,
                frame_metrics(),
            ));
        }
        // A steady pan downward, one refresh at a time.
        let ty = if stacking || editing { 0. } else { camera_top } - (frame as f32) * 6.;
        state.set_viewport(0., ty, scale, w * DPR, h * DPR, DPR);
        let t = Instant::now();
        let ft = state.render(BUDGET_MS, &clock);
        let wall = t.elapsed().as_secs_f64() * 1000.;
        let m = frame_metrics();
        if let Some(row) = rows.last_mut().filter(|row| row.0 == frame && row.1) {
            row.3 = wall;
            row.4 = m;
        } else {
            rows.push((frame, streaming, 0., wall, m));
        }
        if !streaming && ft == FrameType::Full && m.tiles_pending_remaining == 0 {
            break;
        }
    }

    let print = std::env::var("AGENT_FRAMES").is_ok();
    let mut totals = Vec::new();
    for (frame, streaming, apply, render, m) in &rows {
        let total = apply + render;
        totals.push((*streaming, total));
        if print {
            eprintln!(
                "{frame:4} stream={} apply={apply:6.1} render={render:6.1} total={:6.1} unattr={:6.1} reindex={:5.1} text={:5.1} tile={:6.1} snap={:5.1} decode={:5.1} upgrade={:5.1} compose={:4.1} house={:4.1} painted={:3} pending={:4} rebakes={:3} walk={:6}",
                *streaming as u8,
                ms(m.total_frame_us),
                ms(m.unattributed_frame_us),
                ms(m.reindex_us),
                ms(m.text_layout_us + m.override_text_us),
                ms(m.tile_paint_us),
                ms(m.instance_snapshot_us),
                ms(m.decode_us),
                ms(m.asset_upgrade_us),
                ms(m.blit_visible_us + m.blit_chrome_us + m.flush_submit_us),
                ms(m.housekeeping_us + m.staleness_us + m.eviction_us),
                m.tiles_painted,
                m.tiles_pending_remaining,
                m.effect_rebakes,
                m.paint_walk_nodes,
            );
        }
    }
    for streaming in [true, false] {
        let v: Vec<f64> = totals
            .iter()
            .filter(|r| r.0 == streaming)
            .map(|r| r.1)
            .collect();
        eprintln!(
            "batch={batch} edit={editing} phase={} frames={} max={:.1} p95={:.1} mean={:.1} over20={}",
            if streaming { "stream" } else { "settle" },
            v.len(),
            percentile(&v, 1.),
            percentile(&v, 0.95),
            v.iter().sum::<f64>() / v.len().max(1) as f64,
            v.iter().filter(|&&x| x > 20.).count(),
        );
    }
    let sum = |f: fn(&render_core::metrics::FrameMetrics) -> u32| {
        rows.iter()
            .filter(|r| r.1)
            .map(|r| ms(f(&r.4)))
            .sum::<f64>()
    };
    eprintln!(
        "stream sums: apply={:.0} render={:.0} reindex={:.0} text={:.0} tile={:.0} compose={:.0} house={:.0}",
        rows.iter().filter(|r| r.1).map(|r| r.2).sum::<f64>(),
        rows.iter().filter(|r| r.1).map(|r| r.3).sum::<f64>(),
        sum(|m| m.reindex_us),
        sum(|m| m.text_layout_us + m.override_text_us),
        sum(|m| m.tile_paint_us),
        sum(|m| m.blit_visible_us + m.blit_chrome_us + m.flush_submit_us),
        sum(|m| m.housekeeping_us + m.staleness_us + m.eviction_us),
    );
}
