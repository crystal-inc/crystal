// P0 #14 regression (docs/render-core-audit/00-podsumowanie-i-plan.md,
// docs/render-core-audit/02-modifiers-presence.md finding #4): `set_modifier_box`
// (the FFI entry point behind `Modifiers::set_box`) had no upstream size
// validation. A corrupted/fuzzed gesture box — the audit's worked example is
// ~1e9 world units — turns into a `TileRange` the tile indexer must fully
// iterate: `render::engine::tiles::update_subtree_tiles` derives a shape's
// tiles via `world_to_tiles` at `CANONICAL_INDEX_FACTOR` (1.0), where world
// span == device span, so a 1e9 box covers ~(1e9 / TILE_SIZE)² ≈ 4e12 tiles —
// each a `HashMap`/`HashSet` insert, not a scalar op — wedging the render
// thread indefinitely.
//
// This reproduces the REAL production pipeline for a root-level shape
// (`Modifiers::effective_local` → `world_to_tiles` at `CANONICAL_INDEX_FACTOR`
// → `TileGrid::insert`) — exactly what `update_subtree_tiles` does, minus the
// ancestor-affine composition, which is the identity matrix for a root shape
// with no parent. That whole pipeline is pure CPU (no GPU/Skia), so — unlike
// the P0 #15/#16 cases, which need a real `RenderState`/chrome decode — this
// stays a plain (non-`_metal`) integration test.
//
// Watchdog pattern mirrors `tests/delta_fuzz.rs`'s P0 #13 cases (same
// rationale: Rust has no safe way to kill a thread, so a timed-out case is
// intentionally leaked). Duplicated rather than imported: each `tests/*.rs`
// file compiles as its own independent crate (no `tests/common/` module in
// this crate), and delta_fuzz's helper is a private `fn`, not `pub`.

use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use render_core::scene::modifiers::Modifiers;
use render_core::scene::shape::Shape;
use render_core::scene::shapes_pool::ROOT_PARENT;
use render_core::tiles::grid::{world_to_tiles, Bounds, TileGrid, CANONICAL_INDEX_FACTOR};

/// See `tests/delta_fuzz.rs`'s `assert_returns_within` for the full
/// calibration notes (timeout choice, leaked-thread safety argument). Same
/// shape, duplicated locally.
fn assert_returns_within<F: FnOnce() + Send + 'static>(f: F, timeout: Duration, what: &str) {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        f();
        // Ignore send errors: if the receiver already timed out and moved on,
        // there's nothing left to notify.
        let _ = tx.send(());
    });
    match rx.recv_timeout(timeout) {
        Ok(()) => {}
        Err(mpsc::RecvTimeoutError::Timeout) => {
            panic!(
                "HANG DETECTED (regression — P0 #14, box-override TileRange cap \
                 in `Modifiers::set_box`): {what} did not return within {timeout:?}. \
                 This was fixed by clamping `w`/`h` to `MAX_MODIFIER_BOX_SPAN` in \
                 `scene/modifiers.rs`; something reintroduced an unbounded box."
            );
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            panic!("{what}: watchdog thread vanished without signalling (unexpected)");
        }
    }
}

const WATCHDOG_TIMEOUT: Duration = Duration::from_secs(2);

/// A minimal root-level (no parent) shape — the ancestor-affine composition
/// `update_subtree_tiles` would otherwise do collapses to the identity, so the
/// box override's own `w`/`h` is the whole story for the resulting device span.
fn root_shape(id: u32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        ..Shape::default()
    }
}

#[test]
fn giant_box_override_tile_range_does_not_hang_the_grid() {
    assert_returns_within(
        || {
            let mut mods = Modifiers::new();
            // The audit's worked example: a box on the order of 1e9 world units.
            mods.set_box(
                1,
                0.0,
                0.0,
                1_000_000_000.0,
                1_000_000_000.0,
                0.0,
                0.0,
                false,
            );
            let eff = mods.effective_local(&root_shape(1));
            let range = world_to_tiles(
                &Bounds {
                    x: eff.x,
                    y: eff.y,
                    w: eff.w,
                    h: eff.h,
                },
                CANONICAL_INDEX_FACTOR,
                1.0,
            );
            let mut grid = TileGrid::new();
            // The exact operation `update_subtree_tiles` performs per shape —
            // pre-fix this iterates ~(1e9 / 512)² ≈ 4e12 tiles.
            grid.insert(1, range);
        },
        WATCHDOG_TIMEOUT,
        "TileGrid::insert with a ~1e9-world-unit box-override range",
    );
}

// NOTE on the negative-dimension case: a giant NEGATIVE w/h does NOT reproduce
// this hang — `world_to_tiles`'s `ceil_exclusive_tile` already treats a
// `far <= near` span (which any negative `dev_w`/`dev_h` produces) as
// degenerate and collapses it to the single near tile, regardless of
// magnitude. So there is nothing to watchdog on that side. `Modifiers::
// set_box` still clamps a negative `w`/`h`'s MAGNITUDE (preserving its sign —
// a negative dimension is a legitimate flip elsewhere in the pipeline, e.g.
// the paint walk's own local-matrix composition, not just the tile indexer) —
// covered deterministically by `set_box_clamps_giant_negative_dimensions_
// preserving_sign` in `src/scene/modifiers.rs`'s own unit tests, no watchdog
// needed since it was never a hang risk.
