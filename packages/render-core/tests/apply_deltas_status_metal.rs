//! `RenderState::apply_deltas` FFI status-code contract (render-core-audit P0
//! #19). Drives a REAL `RenderState` over an offscreen Metal surface: the
//! pool-only half of this contract (a malformed mid-buffer leaves earlier
//! records applied, `DeltaError::code()`'s exact numbers) is already pinned
//! GPU-free in `tests/delta_fuzz.rs`; this file exists for the ONE thing that
//! needs a real `RenderState`: proving the **tile GRID** side of the contract;
//! a rejected buffer's upserted-but-unindexed ids never paint, and a
//! subsequent BULK buffer catches the grid up so the scene renders correctly
//! again. `RenderState::apply_deltas`'s own doc comment (render/engine/delta.rs)
//! is the single source of truth for the contract this test exercises.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the other native GPU tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    HEADER_FLAG_BULK, KIND_RECT, RECORD_TAG_V2_SIZE, SECTION_BIT_FILLS,
};
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{core_bytes, header, solid_fills, write_upsert};

/// A bogus record tag: op byte 99 (not UPSERT/REMOVE/REORDER), zero-length body.
fn write_bogus_op(buf: &mut Vec<u8>) {
    buf.push(99);
    buf.extend_from_slice(&[0u8; 3]); // pad
    buf.extend_from_slice(&0u32.to_le_bytes()); // bodyLen 0
    debug_assert_eq!(RECORD_TAG_V2_SIZE, 8);
}

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

/// A single RED rect at (40,40)-(160,160), id=1, as a BULK buffer.
fn red_rect_bulk() -> Vec<u8> {
    let mut buf = header(1, HEADER_FLAG_BULK);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 40.0, 40.0, 120.0, 120.0, SECTION_BIT_FILLS),
        &solid_fills(RED),
    );
    buf
}

/// The SAME red rect (id=1) PLUS a BLUE rect (id=2) at (300,40)-(420,160): a
/// complete, well-formed BULK buffer (the eventual recovery step).
fn red_and_blue_bulk() -> Vec<u8> {
    let mut buf = header(2, HEADER_FLAG_BULK);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 40.0, 40.0, 120.0, 120.0, SECTION_BIT_FILLS),
        &solid_fills(RED),
    );
    write_upsert(
        &mut buf,
        &core_bytes(
            2,
            0,
            KIND_RECT,
            300.0,
            40.0,
            120.0,
            120.0,
            SECTION_BIT_FILLS,
        ),
        &solid_fills(BLUE),
    );
    buf
}

/// An INCREMENTAL (non-BULK) buffer: record 1 validly UPSERTs the blue rect
/// (id=2), record 2 is a bogus op; `apply_deltas` must reject this with
/// `UnknownOp(99)` → status `-3`, AFTER record 1 already landed in the pool
/// (the partial-apply contract) but crucially BEFORE any tile-grid work runs
/// for it (the early `?` in `apply_scene_edit` short-circuits before the
/// grid-touching code even sees `applied.upserted`).
fn malformed_incremental_upserts_blue_then_bogus_op() -> Vec<u8> {
    let mut buf = header(2, 0);
    write_upsert(
        &mut buf,
        &core_bytes(
            2,
            0,
            KIND_RECT,
            300.0,
            40.0,
            120.0,
            120.0,
            SECTION_BIT_FILLS,
        ),
        &solid_fills(BLUE),
    );
    write_bogus_op(&mut buf);
    buf
}

fn bad_magic_bulk() -> Vec<u8> {
    let mut buf = red_rect_bulk();
    buf[0] = 0x00; // corrupt the first magic byte
    buf
}

fn bad_version_bulk() -> Vec<u8> {
    let mut buf = red_rect_bulk();
    buf[4..6].copy_from_slice(&999u16.to_le_bytes());
    buf
}

fn render_once(state: &mut RenderState) {
    let clock = InstantClock::new();
    state.render(1000.0, &clock); // generous budget → a Full frame
}

fn is_red(px: [u8; 4]) -> bool {
    px[0] > 200 && px[1] < 60 && px[2] < 60
}
fn is_blue(px: [u8; 4]) -> bool {
    px[2] > 200 && px[0] < 60 && px[1] < 60
}

const SURFACE: i32 = 512;

fn make_state() -> Option<RenderState> {
    let (ctx, screen) = offscreen_pair(SURFACE, SURFACE)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    Some(state)
}

/// `apply_deltas` returns the documented status codes end-to-end through a real
/// `RenderState`: `0` on success, the fixed negative `DeltaError::code()` on a
/// rejected buffer (header-level `Magic`/`Version`, and one body-level
/// `UnknownOp` representative: every other `DeltaError` variant's mapping is
/// already pinned GPU-free by `apply_delta_v2.rs`'s own unit tests +
/// `delta_fuzz.rs`; this only needs to prove the FFI wiring, not re-derive the
/// whole mapping).
#[test]
fn apply_deltas_returns_the_documented_status_codes() {
    let Some(mut state) = make_state() else {
        eprintln!("apply_deltas_status: no system-default Metal device, skipping");
        return;
    };

    assert_eq!(
        state.apply_deltas(&red_rect_bulk()),
        0,
        "a well-formed BULK must return 0"
    );
    assert_eq!(
        state.apply_deltas(&bad_magic_bulk()),
        -1,
        "Magic must map to -1"
    );
    assert_eq!(
        state.apply_deltas(&bad_version_bulk()),
        -2,
        "Version must map to -2"
    );
    assert_eq!(
        state.apply_deltas(&malformed_incremental_upserts_blue_then_bogus_op()),
        -3,
        "UnknownOp must map to -3"
    );
}

/// The GRID half of the partial-apply contract (the POOL half is already
/// proven GPU-free in `delta_fuzz.rs`). Sequence:
///
///   1. BULK-seed a red rect. Render: it paints.
///   2. Send a malformed INCREMENTAL buffer that upserts a blue rect THEN hits
///      a bogus op. `apply_deltas` returns < 0. The blue rect is now IN THE
///      POOL (partial apply) but the tile grid was never told about it (the
///      early `?` skips every grid-touching line), so it must NOT render.
///   3. Send a fresh, COMPLETE BULK (red + blue). `apply_deltas` returns `0`.
///      BOTH rects must now render correctly: the only legal recovery
///      (`RenderState::apply_deltas`'s own contract) fully reconciles pool
///      AND grid, exactly as documented.
#[test]
fn malformed_mid_buffer_then_bulk_resync_reconciles_pool_and_grid() {
    let Some(mut state) = make_state() else {
        eprintln!("apply_deltas_status: no system-default Metal device, skipping");
        return;
    };

    // Step 1: seed + render the red rect.
    assert_eq!(state.apply_deltas(&red_rect_bulk()), 0);
    render_once(&mut state);
    let red_px = state.screen_pixel(80, 80);
    assert!(
        is_red(red_px),
        "red rect must paint after the seed bulk, got {red_px:?}"
    );
    let blue_region_before = state.screen_pixel(360, 80);
    assert!(
        !is_blue(blue_region_before),
        "nothing painted at the blue rect's region yet"
    );

    // Step 2: the malformed incremental; status must be negative (UnknownOp = -3).
    let status = state.apply_deltas(&malformed_incremental_upserts_blue_then_bogus_op());
    assert_eq!(status, -3);

    // The blue rect is in the POOL now (partial apply) but the GRID never
    // learned about it: render must still show NOTHING blue there, and the
    // red rect must be completely unaffected.
    render_once(&mut state);
    let red_px_after_partial = state.screen_pixel(80, 80);
    assert!(
        is_red(red_px_after_partial),
        "red rect must be untouched by the rejected incremental, got {red_px_after_partial:?}"
    );
    let blue_region_after_partial = state.screen_pixel(360, 80);
    assert!(
        !is_blue(blue_region_after_partial),
        "the pool-only blue rect (grid never indexed it) must NOT paint, got {blue_region_after_partial:?}"
    );

    // Step 3: the ONLY legal recovery (a fresh, COMPLETE BULK) reconciles
    // both the pool and the grid. Both rects must now render correctly.
    assert_eq!(state.apply_deltas(&red_and_blue_bulk()), 0);
    render_once(&mut state);
    let red_px_final = state.screen_pixel(80, 80);
    let blue_px_final = state.screen_pixel(360, 80);
    assert!(
        is_red(red_px_final),
        "red rect must still paint after the recovery bulk, got {red_px_final:?}"
    );
    assert!(
        is_blue(blue_px_final),
        "blue rect must now paint: the BULK reconciled the grid, got {blue_px_final:?}"
    );
}
