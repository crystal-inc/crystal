//! P0 #15 regression (docs/render-core-audit/00-podsumowanie-i-plan.md,
//! docs/render-core-audit/03-tiling.md): `set_viewport` had NO finiteness guard,
//! unlike `world_to_tiles` (`tiles/grid.rs`), which already fails safe on
//! NaN/inf. A non-finite `scale`/`x`/`y`/`w`/`h`/`dpr` saturates the tile-space
//! casts downstream — worst case, an `inf` pan can make `visible_interest_rects`'
//! `min_x`/`max_x` collapse to DIFFERENT i32 extremes once `ceil_exclusive_tile`'s
//! `- 1` is folded in, producing a `TileRange` spanning ~i32::MIN..=i32::MAX —
//! `range.tiles()` then tries to iterate ~i32² tiles on the very next `render()`,
//! wedging the render thread. This drives a REAL `RenderState` through a Metal
//! offscreen surface (`set_viewport` alone doesn't reach `visible_interest_
//! rects` — the schedule rebuild inside `render()` does), so — unlike P0 #14's
//! pure-CPU repro — this needs the `metal` feature, like the other `_metal.rs`
//! integration tests.
//!
//! Also proves the "keep the previous viewport" contract: after a corrupt
//! `set_viewport` call, a FOLLOW-UP good `set_viewport` + `render()` must still
//! paint correctly — the corrupt call must not have left `RenderState` in a
//! broken/partial state.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::panic;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo, Surface,
};

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
    SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::render::{Clock, RenderState, Viewport};

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// Make a Metal context + an offscreen surface of `(w, h)`. Mirrors
/// `tests/resize_surface_metal.rs` — kept local (each `tests/*.rs` file
/// compiles as its own independent crate; there is no shared `tests/common/`
/// module in this crate today).
fn make_metal(w: i32, h: i32) -> Option<(gpu::DirectContext, Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let surface = offscreen(&mut ctx, w, h)?;
    Some((ctx, surface))
}

fn offscreen(ctx: &mut gpu::DirectContext, w: i32, h: i32) -> Option<Surface> {
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Premul, None);
    gpu::surfaces::render_target(
        ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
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
    core
}

fn fills_section(rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes()); // count
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]); // pad
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

fn bulk_header(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    buf
}

const RED: u32 = 0xFF0000FF;

/// A single RED rect at (40,40)-(160,160) — small enough that a 256² viewport
/// keeps it comfortably centered.
fn one_rect_scene() -> Vec<u8> {
    let mut buf = bulk_header(1);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 40.0, 40.0, 120.0, 120.0, SECTION_BIT_FILLS),
        &fills_section(RED),
    );
    buf
}

fn is_red(px: [u8; 4]) -> bool {
    px[0] > 200 && px[1] < 60 && px[2] < 60
}

/// Build the non-`Send` Metal state on the SAME background worker that will run
/// the action, then start the watchdog only after setup reports ready. Rust has
/// no safe way to kill a thread, so a timed-out setup/action is intentionally
/// leaked. Panics from either phase are propagated as the real failure instead
/// of masquerading as a timeout.
fn assert_returns_within_after_setup<Setup, Action, State>(
    setup: Setup,
    action: Action,
    setup_timeout: Duration,
    timeout: Duration,
    what: &str,
) where
    Setup: FnOnce() -> State + panic::UnwindSafe + Send + 'static,
    Action: FnOnce(State) + Send + 'static,
    State: 'static,
{
    let (ready_tx, ready_rx) = mpsc::channel();
    let (start_tx, start_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    thread::spawn(move || {
        let state = match panic::catch_unwind(setup) {
            Ok(state) => state,
            Err(payload) => {
                let _ = ready_tx.send(Err(payload));
                return;
            }
        };
        if ready_tx.send(Ok(())).is_err() || start_rx.recv().is_err() {
            return;
        }
        let result = panic::catch_unwind(panic::AssertUnwindSafe(|| action(state)));
        let _ = done_tx.send(result);
    });
    match ready_rx.recv_timeout(setup_timeout) {
        Ok(Ok(())) => {}
        Ok(Err(payload)) => panic::resume_unwind(payload),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            panic!("SETUP TIMEOUT: {what} was not ready within {setup_timeout:?}");
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            panic!("{what}: setup worker vanished without signalling (unexpected)");
        }
    }

    let started = Instant::now();
    start_tx
        .send(())
        .unwrap_or_else(|_| panic!("{what}: setup worker vanished before action start"));
    let remaining = timeout.saturating_sub(started.elapsed());
    match done_rx.recv_timeout(remaining) {
        Ok(Ok(())) => {}
        Ok(Err(payload)) => panic::resume_unwind(payload),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            panic!(
                "HANG DETECTED (regression — P0 #15, `set_viewport` finiteness \
                 guard): {what} did not return within {timeout:?}. This was fixed \
                 by rejecting a non-finite x/y/scale/w/h/dpr in \
                 `render::engine::input::RenderState::set_viewport`; something \
                 reintroduced an unguarded non-finite viewport."
            );
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            panic!("{what}: watchdog thread vanished without signalling (unexpected)");
        }
    }
}

const SETUP_TIMEOUT: Duration = Duration::from_secs(30);
const WATCHDOG_TIMEOUT: Duration = Duration::from_secs(2);

/// A full `set_viewport` argument tuple: `(x, y, scale, w, h, dpr)`.
type ViewportArgs = (f32, f32, f32, f32, f32, f32);

/// A sane, all-finite baseline — used for both the pre-corruption paint and
/// the post-corruption recovery check.
const BASELINE: ViewportArgs = (0.0, 0.0, 1.0, 256.0, 256.0, 1.0);

/// Corrupt-call cases. Each overrides ONE field of a NONZERO-pan baseline
/// (`x = 50, y = 30`) so a bad `scale` (or a directly bad `x`/`y`) propagates
/// as a genuinely INFINITE `pan_dx = tx · factor` — `tx = 0` would silently
/// neutralize `0 · inf` to `NaN` (which casts safely to tile `0`, no
/// explosion), masking the exact bug the audit describes. A bad `w` needs no
/// such trick — `visible_interest_rects`' `max_x = surface_w - pan_dx`
/// propagates it directly.
///
/// Traced mechanism (confirmed by hand before writing this): with a genuinely
/// infinite `pan_dx`, `min_x`/`max_x` collapse to `-inf`/`-inf` (or `+inf` on
/// the other sign), whose `(coord / TILE_SIZE).floor() as i32` casts
/// SATURATE — Rust's float→int cast maps `+inf → i32::MAX`, `-inf → i32::MIN`,
/// `NaN → 0`. A bad `w`/`h` alone drives `max_x` to `+inf` while `min_x` stays
/// finite, so the range's `max_col` saturates to `i32::MAX` while `min_col`
/// stays small — a `TileRange` spanning billions of columns.
/// `count_blank_visible` (`render/engine/frame.rs`, called unconditionally at
/// the TOP of `render()`, before any budget check) walks `visible.tiles()`
/// once — that walk alone is the hang, before the schedule/bake budget ever
/// gets a chance to run.
fn corrupt_cases() -> Vec<(&'static str, ViewportArgs)> {
    vec![
        (
            "w = +inf (surface-driven)",
            (0.0, 0.0, 1.0, f32::INFINITY, 256.0, 1.0),
        ),
        (
            "h = +inf (surface-driven)",
            (0.0, 0.0, 1.0, 256.0, f32::INFINITY, 1.0),
        ),
        (
            "x = +inf (pan-driven)",
            (f32::INFINITY, 30.0, 1.0, 256.0, 256.0, 1.0),
        ),
        // Absurd-but-FINITE surface size, sane everything else — does NOT trip
        // `is_finite()`, and (unlike a pan/scale-driven corruption, where the
        // SAME shift moves both `min_x`/`max_x` together) inflates only the
        // `max` side, so `MAX_SANE_SCALE` alone would not catch it either.
        // Needs its OWN `MAX_SANE_SURFACE_PX` gate (see `input.rs`'s doc
        // comment on that constant).
        (
            "w = 1e30 (surface-driven, absurd-but-finite)",
            (0.0, 0.0, 1.0, 1.0e30, 256.0, 1.0),
        ),
        (
            "scale = +inf, nonzero pan (audit's named vector)",
            (50.0, 30.0, f32::INFINITY, 256.0, 256.0, 1.0),
        ),
        (
            "scale = -inf, nonzero pan",
            (50.0, 30.0, f32::NEG_INFINITY, 256.0, 256.0, 1.0),
        ),
        (
            "scale = NaN, nonzero pan",
            (50.0, 30.0, f32::NAN, 256.0, 256.0, 1.0),
        ),
        (
            "scale = 1e30, nonzero pan",
            (50.0, 30.0, 1.0e30, 256.0, 256.0, 1.0),
        ),
        // `x` alone at an absurd-but-finite magnitude, with a SANE scale — the
        // `MAX_SANE_SCALE` gate in `set_viewport` does NOT catch this (scale is
        // fine), so this case exercises `visible_interest_rects`'s saturating
        // arithmetic as the sole remaining defense.
        (
            "x = 1e30, sane scale (pan-only, defense-in-depth)",
            (1.0e30, 30.0, 1.0, 256.0, 256.0, 1.0),
        ),
        // `dpr` multiplies into `factor = scale · dpr` exactly like `scale`, so a
        // huge FINITE dpr reaches the same tile-space casts a huge scale would —
        // needs its own `MAX_SANE_DPR` gate (review tightening of P0 #15).
        (
            "dpr = 1e30 (absurd-but-finite)",
            (50.0, 30.0, 1.0, 256.0, 256.0, 1.0e30),
        ),
        ("dpr = NaN", (50.0, 30.0, 1.0, 256.0, 256.0, f32::NAN)),
        (
            "dpr = -2 (non-positive)",
            (50.0, 30.0, 1.0, 256.0, 256.0, -2.0),
        ),
        (
            "dpr = 0 (non-positive)",
            (50.0, 30.0, 1.0, 256.0, 256.0, 0.0),
        ),
    ]
}

/// For each corrupt case, drive the REAL sequence the audit named dangerous
/// ("set_viewport(...) + a frame"): construct a fresh `RenderState` (built
/// INSIDE the closure — a Metal `DirectContext`/`Surface` aren't `Send`, so it
/// can't be built outside and moved in), paint a baseline frame, corrupt the
/// viewport, render again (the actual hang site — `visible_interest_rects` /
/// `count_blank_visible` run inside `render()`, NOT inside `set_viewport`
/// itself), then recover with a good `set_viewport` and confirm the SAME
/// baseline pixel still paints — proving the corrupted call left `RenderState`
/// usable, not just "didn't crash this one call".
#[test]
fn corrupt_viewport_does_not_hang_and_leaves_the_state_usable() {
    if make_metal(64, 64).is_none() {
        eprintln!("viewport_finite_cap: no system-default Metal device — skipping");
        return;
    }

    for (label, corrupt) in corrupt_cases() {
        assert_returns_within_after_setup(
            move || {
                let (ctx, screen) = make_metal(256, 256).expect("checked available above");
                let viewport = Viewport {
                    scale: 1.0,
                    dpr: 1.0,
                    surface_w: 256.0,
                    surface_h: 256.0,
                    ..Viewport::default()
                };
                let mut state = RenderState::new(ctx, screen, viewport);
                render_core::testing::configure_test_background(&mut state);
                state.apply_deltas(&one_rect_scene());
                state
            },
            move |mut state| {
                // Baseline: a normal frame paints the red rect.
                let (x, y, scale, w, h, dpr) = BASELINE;
                state.set_viewport(x, y, scale, w, h, dpr);
                let clock = InstantClock {
                    start: Instant::now(),
                };
                state.render(1000.0, &clock);
                let baseline = state.screen_pixel(80, 80);
                assert!(
                    is_red(baseline),
                    "baseline frame must paint red, got {baseline:?}"
                );

                // Corrupt: the audit's exact scenario — `set_viewport` with a
                // non-finite/absurd field, then a frame. Pre-fix, this is the hang
                // site (or an OOB / saturated-cast panic for some inputs).
                let (x, y, scale, w, h, dpr) = corrupt;
                state.set_viewport(x, y, scale, w, h, dpr);
                let clock = InstantClock {
                    start: Instant::now(),
                };
                state.render(1000.0, &clock);

                // Recovery: a subsequent GOOD `set_viewport` must still work — the
                // corrupt call must have been REJECTED (keeping the last-known-good
                // viewport), not partially applied.
                let (x, y, scale, w, h, dpr) = BASELINE;
                state.set_viewport(x, y, scale, w, h, dpr);
                let clock = InstantClock {
                    start: Instant::now(),
                };
                state.render(1000.0, &clock);
                let recovered = state.screen_pixel(80, 80);
                assert!(
                    is_red(recovered),
                    "viewport must stay usable after {label}: recovery frame did not \
                     paint red, got {recovered:?}"
                );
            },
            SETUP_TIMEOUT,
            WATCHDOG_TIMEOUT,
            &format!("set_viewport({label}) + render"),
        );
    }
}
