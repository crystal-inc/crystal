#![cfg(feature = "metal")]
//! Native-driver integration tests. Every test skips gracefully when no Metal
//! device is available (mirrors `golden_metal`'s behavior) so headless CI stays
//! green. Grown further in Task 7 (the on-screen present loop).

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, UPSERT_CORE_SIZE,
};
use render_core::native_api::{BuiltTarget, HostConfig, OffscreenTarget, RenderHost};
use render_core::platform::metal;
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

const SIZE: i32 = 256;

/// Mirror how `golden_metal`'s `render_state_native` module builds its Viewport
/// (copied, not invented — the crate's `Viewport` fields are `surface_w` /
/// `surface_h`, not `width` / `height`). Parameterized `(w, h)` so the host
/// lifecycle tests can request their own surface size.
fn viewport(w: f32, h: f32) -> Viewport {
    Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: w,
        surface_h: h,
        ..Viewport::default()
    }
}

/// Build a BULK delta buffer carrying ONE visible rect at (10,10) 80×60 — copied
/// verbatim from `golden_metal.rs`'s `tiny_scene_delta`, assembled from the PUBLIC
/// generated layout constants so it stays in lockstep with the wire layout.
fn tiny_scene_delta() -> Vec<u8> {
    let mut buf = Vec::new();
    // 12-byte header: magic, version, record count = 1, BULK flag.
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    // One UPSERT record: 8-byte tag (op + 3 pad + bodyLen) then the 64-byte CORE
    // block with no trailing sections.
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&(UPSERT_CORE_SIZE as u32).to_le_bytes());

    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_RECT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&10.0f32.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&10.0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&80.0f32.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&60.0f32.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    buf.extend_from_slice(&core);
    buf
}

/// Drive `render` to completion (drain the timesliced schedule to a Full frame).
fn render_to_full(state: &mut RenderState) {
    let clock = InstantClock::new();
    while state.render(16.0, &clock) == FrameType::Partial {}
}

/// `swap_screen` replaces the held on-screen surface with a fresh SAME-SIZE target
/// (the per-frame Metal drawable rotation) WITHOUT invalidating tiles/caches. The
/// composition must repaint fully onto the new surface — the tile architecture
/// recomposes the screen every frame in `blit_visible`, so a fresh target is sound.
#[test]
fn swap_screen_keeps_composition() {
    let Some((ctx, screen)) = metal::offscreen_pair(SIZE, SIZE) else {
        eprintln!(
            "swap_screen_keeps_composition: no Metal device available; skipping \
             (needs a GUI/GPU session)"
        );
        return;
    };
    // The context is a ref-counted skia-safe handle: clone it so `RenderState`
    // owns one reference while we keep one to mint a fresh surface on the SAME GPU
    // context (surfaces are context-bound — a swap target must share the context).
    let mut ctx = ctx;
    let mut state = RenderState::new(ctx.clone(), screen, viewport(SIZE as f32, SIZE as f32));

    // A background color makes the sampled pixel provably non-zero, so the
    // before/after equality actually witnesses a recompose (a fresh un-painted
    // surface would read all-zero and fail the assert).
    state.set_background(0xF6F7F8, 0xE0E0E0, 1 /* plain */);
    assert!(
        state.apply_deltas(&tiny_scene_delta()) >= 0,
        "the BULK tiny-scene delta applies cleanly"
    );
    render_to_full(&mut state);
    let before = state.sample_pixels(128, 128, 1, 1);
    assert!(!before.is_empty(), "the first frame read back a pixel");
    assert_ne!(before, vec![0, 0, 0, 0], "background composed (non-zero pixel)");

    // Swap to a FRESH surface of the SAME size and re-render: the composition must
    // repaint fully onto the new target (tiles recompose every frame). A same-value
    // `set_viewport` re-marks the frame so a woken render recomposes.
    let fresh = metal::offscreen_surface(&mut ctx, SIZE, SIZE).unwrap();
    state.swap_screen(fresh);
    state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
    render_to_full(&mut state);
    let after = state.sample_pixels(128, 128, 1, 1);

    assert_eq!(before, after, "fresh screen must recompose identically");
}

// ──────────────────── TASK 6: RenderHost lifecycle ──────────────────────────
//
// The native driver: a render thread owning `RenderState` behind an
// export-mirroring channel. Each test skips gracefully when no Metal device is
// available (offscreen probe first), so headless CI stays green.

/// Build a live host over a 256² offscreen Metal surface, or `None` on a headless
/// box. The builder closure runs ON the render thread (DirectContext/Surface are
/// !Send) and hands back everything the loop needs.
fn spawn_offscreen_host() -> Option<RenderHost> {
    // Metal availability probe: if we can't even mint an offscreen pair here, the
    // builder would return `None` on the thread and spawn would fail — skip.
    metal::offscreen_pair(64, 64)?;
    RenderHost::spawn(
        || {
            let (ctx, screen) = metal::offscreen_pair(SIZE, SIZE)?;
            Some(BuiltTarget {
                ctx,
                screen,
                target: Box::new(OffscreenTarget),
                resize: Box::new(metal::offscreen_surface),
            })
        },
        HostConfig {
            viewport: viewport(SIZE as f32, SIZE as f32),
            budget: None,
            frame_budget_ms: 16.0,
        },
    )
    .ok()
}

#[test]
fn host_spawns_renders_and_shuts_down() {
    let Some(mut host) = spawn_offscreen_host() else {
        eprintln!("host_spawns_renders_and_shuts_down: no Metal device; skipping");
        return;
    };
    assert!(host.is_alive());
    assert_eq!(host.apply_deltas(tiny_scene_delta()).unwrap(), 0);
    let px = host.sample_pixels(128, 128, 1, 1).unwrap();
    assert_eq!(px.len(), 4);
    host.shutdown(); // must join without hanging
    assert!(!host.is_alive());
}

#[test]
fn spawn_failure_reports_error() {
    // A builder that always yields `None` (no target) must surface a spawn error,
    // NOT a live host — this path is independent of Metal availability.
    let err = RenderHost::spawn(
        || None,
        HostConfig {
            viewport: viewport(64.0, 64.0),
            budget: None,
            frame_budget_ms: 16.0,
        },
    );
    assert!(err.is_err());
}
