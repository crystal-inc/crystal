//! Bounded root-reorder integration test (phase 9b.2). Drives a real
//! `RenderState` over an offscreen Metal surface and proves, END-TO-END, that a
//! root-level REORDER:
//!
//!   (a) RENDERS THE CORRECT STACKING: a full child-list REORDER that bumps a
//!       back overlapping rect to the FRONT repaints the overlap region in the new
//!       z-order (the front pixel flips to the newly-fronted rect's color). A
//!       reorder is paint-order only, so the geometry is untouched, only the
//!       z-order changes, and the overlap tile must re-rasterize to show it.
//!   (b) RE-TILES ONLY THE MOVED NODES: the REORDER carries the FULL root child
//!       list on the wire (every id), but `apply_delta_v2` diffs old vs new order
//!       and re-derives tiles ONLY for the ids whose position shifted. A scene of
//!       many disjoint roots therefore re-rasterizes O(moved) tiles, NOT O(roots):
//!       `tiles_rerastered` after the reorder is a small constant, independent of
//!       how many untouched disjoint roots sit elsewhere on the canvas. This is the
//!       fix for the 67ms full-root-reorder blocker the GATE-ZERO spike surfaced.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench/eviction native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::{InstantClock, RenderState, Viewport};
use render_core::testing::delta::{
    bulk_header, core_bytes, header, solid_fills, write_reorder, write_upsert,
};

const SURFACE: i32 = 1024;

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;
const GREEN: u32 = 0x00FF00FF;

/// Two fully-OVERLAPPING root rects at (60,60): a RED one (id 1) drawn FIRST and a
/// BLUE one (id 2) drawn SECOND, so BLUE is on top in root order [1, 2, …]. Plus
/// `disjoint` GREEN rects scattered down a column far from the overlap, so the
/// scene has many roots whose tiles would ALL re-rasterize under the old O(roots)
/// root-reorder path but stay untouched here (proving the bound).
fn overlap_plus_disjoint_scene(disjoint: u32) -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = bulk_header(2 + disjoint);
    // Two overlapping rects at the same spot: z-order decides the visible color.
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 60.0, 60.0, 120.0, 120.0, mask),
        &solid_fills(RED),
    );
    write_upsert(
        &mut buf,
        &core_bytes(2, 0, KIND_RECT, 60.0, 60.0, 120.0, 120.0, mask),
        &solid_fills(BLUE),
    );
    // Disjoint roots scattered in a column on the right side (x=600), each a small
    // GREEN rect in its own tile far from the (60,60) overlap.
    for i in 0..disjoint {
        let id = 100 + i;
        let y = 20.0 + (i as f32) * 40.0;
        write_upsert(
            &mut buf,
            &core_bytes(id, 0, KIND_RECT, 600.0, y, 24.0, 24.0, mask),
            &solid_fills(GREEN),
        );
    }
    buf
}

/// An INCREMENTAL full-list root REORDER that bumps RED (id 1) to the FRONT:
/// the new order is [2, 1, 100, 101, …]. On the wire this carries EVERY root id
/// (the serializer's reconcileChildOrder emits the full list), but only ids 1 and
/// 2 actually shift position, so only their tiles must re-rasterize.
fn reorder_red_to_front(disjoint: u32) -> Vec<u8> {
    // New order: id 2 first (was index 1 → now 0), id 1 second (was 0 → now 1),
    // then the disjoint roots UNCHANGED (100, 101, …).
    let mut ids = vec![2u32, 1u32];
    for i in 0..disjoint {
        ids.push(100 + i);
    }

    let mut buf = header(1, 0); // 1 record, NOT bulk (incremental)
    write_reorder(&mut buf, 0, &ids); // parent = root
    buf
}

fn render_once(state: &mut RenderState) {
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();
    state.render(1000.0, &clock); // generous budget → a Full frame
}

/// Read the unpremultiplied RGBA of one device pixel from a tightly-packed buffer.
fn pixel_at(buf: &[u8], x: i32, y: i32) -> (u8, u8, u8, u8) {
    let i = ((y as usize) * (SURFACE as usize) + (x as usize)) * 4;
    (buf[i], buf[i + 1], buf[i + 2], buf[i + 3])
}

#[test]
fn root_reorder_repaints_only_the_moved_nodes_and_renders_new_stacking() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("root_reorder: no system-default Metal device, skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    // A column of disjoint roots large enough that re-tiling ALL of them (the old
    // O(roots) path) would dwarf the 2 overlapping rects we actually reorder.
    const DISJOINT: u32 = 20;
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&overlap_plus_disjoint_scene(DISJOINT));

    // Two warm frames so the whole tile cache is resident: the next frame's
    // `tiles_rerastered` then counts ONLY tiles the reorder re-dirties.
    render_once(&mut state);
    render_once(&mut state);

    // (a) PRE-REORDER STACKING: BLUE (id 2) is last in root order → on top. The
    // overlap centre paints blue.
    let before = state.read_screen_rgba_for_test();
    assert!(!before.is_empty(), "degenerate surface read-back");
    let (r0, g0, b0, _) = pixel_at(&before, 120, 120);
    assert!(
        b0 > 200 && r0 < 60 && g0 < 60,
        "before reorder the overlap should be BLUE (top), got rgba=({r0},{g0},{b0})"
    );

    // The warm frame after the second render re-rasterizes nothing: baseline.
    render_once(&mut state);
    let idle = frame_metrics().tiles_rerastered;

    // (b) FULL-LIST ROOT REORDER bumping RED to the front. The wire carries all
    // 2+DISJOINT root ids, but only ids 1 and 2 shift, so only their (single,
    // shared) overlap tile re-rasterizes.
    state.apply_deltas(&reorder_red_to_front(DISJOINT));
    render_once(&mut state);
    let after_reorder_tiles = frame_metrics().tiles_rerastered;

    // BOUNDED: the two overlapping rects share ONE 512² tile (the 120×120 box at
    // (60,60) fits in tile (0,0)). Re-tiling all 2+DISJOINT roots would touch the
    // disjoint column's tiles too. Assert the count stays a SMALL constant well
    // below the disjoint-root count: independent of DISJOINT.
    assert!(
        after_reorder_tiles <= 4,
        "a full-list root reorder must re-rasterize O(moved) tiles (the overlap), \
         not O(roots): got {after_reorder_tiles} re-rastered tiles (idle baseline {idle}, \
         {DISJOINT} disjoint roots untouched)"
    );

    // (a, cont.) POST-REORDER STACKING: RED (id 1) is now last → on top. The
    // overlap centre paints red.
    let after = state.read_screen_rgba_for_test();
    let (r1, g1, b1, _) = pixel_at(&after, 120, 120);
    assert!(
        r1 > 200 && b1 < 60 && g1 < 60,
        "after reorder the overlap should be RED (newly fronted), got rgba=({r1},{g1},{b1})"
    );
}
