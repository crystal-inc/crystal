#![cfg(feature = "metal")]
//! Native-driver integration tests. Every test skips gracefully when no Metal
//! device is available (mirrors `golden_metal`'s behavior) so headless CI stays
//! green. Grown further in Task 7 (the on-screen present loop).

use render_core::native_api::{
    BuiltTarget, FrameTarget, HostConfig, HostDead, OffscreenTarget, RenderDrivePolicy, RenderHost,
    RenderSettleError, RenderSettleStatus,
};
use render_core::platform::metal;
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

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

/// The shared BULK "tiny scene" delta (ONE visible amber rect at (10,10) 80×60).
/// Promoted to `render_core::testing::tiny_scene_delta_v2` so the `metal_window`
/// example and these tests share ONE builder; here we drop the rect id (the tests
/// don't drive `set_modifier`). Its solid fill is inert to these tests — they
/// assert the buffer applies cleanly and sample the background, never the rect.
fn tiny_scene_delta() -> Vec<u8> {
    render_core::testing::tiny_scene_delta_v2().0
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
    render_core::testing::configure_test_background(&mut state);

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
    assert_ne!(
        before,
        vec![0, 0, 0, 0],
        "background composed (non-zero pixel)"
    );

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
            render_drive: RenderDrivePolicy::Autonomous,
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
    assert!(
        host.sample_pixels(128, 128, 1, 1).unwrap().is_empty(),
        "read-back stays unavailable until the host supplies a background",
    );
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    let px = host.sample_pixels(128, 128, 1, 1).unwrap();
    assert_eq!(px.len(), 4);
    host.shutdown(); // must join without hanging
    assert!(!host.is_alive());
}

struct FlakyOffscreenTarget {
    attempts: Arc<AtomicUsize>,
}

impl render_core::native_api::FrameTarget for FlakyOffscreenTarget {
    fn begin_frame(
        &mut self,
        _ctx: &mut skia_safe::gpu::DirectContext,
        _state: &mut RenderState,
    ) -> bool {
        self.attempts.fetch_add(1, Ordering::SeqCst) > 0
    }

    fn end_frame(&mut self, ctx: &mut skia_safe::gpu::DirectContext) {
        ctx.flush_and_submit();
    }
}

#[test]
fn host_retries_first_frame_after_a_missing_drawable() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let target_attempts = Arc::clone(&attempts);
    let Ok(mut host) = RenderHost::spawn(
        move || {
            let (ctx, screen) = metal::offscreen_pair(SIZE, SIZE)?;
            Some(BuiltTarget {
                ctx,
                screen,
                target: Box::new(FlakyOffscreenTarget {
                    attempts: target_attempts,
                }),
                resize: Box::new(metal::offscreen_surface),
            })
        },
        HostConfig {
            viewport: viewport(SIZE as f32, SIZE as f32),
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    ) else {
        eprintln!("host_retries_first_frame_after_a_missing_drawable: no Metal device; skipping");
        return;
    };

    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    let deadline = Instant::now() + Duration::from_secs(1);
    while attempts.load(Ordering::SeqCst) < 2 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(5));
    }

    assert!(
        attempts.load(Ordering::SeqCst) >= 2,
        "the pending first frame must retry after the drawable returns",
    );
    assert_eq!(host.sample_pixels(128, 128, 1, 1).unwrap().len(), 4);
    host.shutdown();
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
            render_drive: RenderDrivePolicy::Autonomous,
        },
    );
    assert!(err.is_err());
}

fn spawn_explicit_offscreen_host() -> Option<RenderHost> {
    metal::offscreen_pair(1, 1)?;
    RenderHost::spawn(
        || OffscreenTarget::build_metal(SIZE, SIZE),
        HostConfig {
            viewport: viewport(SIZE as f32, SIZE as f32),
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Explicit,
        },
    )
    .ok()
}

struct PanickingTarget;

impl FrameTarget for PanickingTarget {
    fn begin_frame(
        &mut self,
        _ctx: &mut skia_safe::gpu::DirectContext,
        _state: &mut RenderState,
    ) -> bool {
        panic!("injected frame panic");
    }

    fn end_frame(&mut self, _ctx: &mut skia_safe::gpu::DirectContext) {}
}

fn spawn_panicking_explicit_offscreen_host() -> Option<RenderHost> {
    RenderHost::spawn(
        || {
            let built = OffscreenTarget::build_metal(SIZE, SIZE)?;
            Some(BuiltTarget {
                target: Box::new(PanickingTarget),
                ..built
            })
        },
        HostConfig {
            viewport: viewport(SIZE as f32, SIZE as f32),
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Explicit,
        },
    )
    .ok()
}

#[test]
fn explicit_host_requires_bounded_wait_and_exposes_geometry_without_hidden_render() {
    let Some(mut host) = spawn_explicit_offscreen_host() else {
        eprintln!("explicit_host_requires_bounded_wait: no Metal device; skipping");
        return;
    };
    let (delta, id) = render_core::testing::tiny_scene_delta_v2();
    assert_eq!(host.apply_deltas(delta).unwrap(), 0);
    assert_eq!(
        host.node_export_geometry(id, 1.0, true).unwrap(),
        Some([10, 10, 80, 60])
    );
    assert_eq!(
        host.wait_until_full(1, 10.0),
        Err(RenderSettleError::BackgroundUnready)
    );
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    assert_eq!(
        host.wait_until_full(0, 10.0),
        Err(RenderSettleError::InvalidBudget)
    );
    assert_eq!(
        host.wait_until_full(1, f64::NAN),
        Err(RenderSettleError::InvalidBudget)
    );
    let evidence = host.wait_until_full(240, 30_000.0).unwrap();
    assert_eq!(evidence.status, RenderSettleStatus::Full);
    assert!(evidence.frames >= 1);
    let already_clean = host.wait_until_full(1, 1.0).unwrap();
    assert_eq!(already_clean.status, RenderSettleStatus::Full);
    assert_eq!((already_clean.frames, already_clean.elapsed_ms), (0, 0.0));
    host.shutdown();
}

#[test]
fn autonomous_wait_is_rejected_and_cancellation_is_out_of_lock_and_permanent() {
    let Some(mut autonomous) = spawn_offscreen_host() else {
        eprintln!("autonomous_wait_is_rejected: no Metal device; skipping");
        return;
    };
    assert_eq!(
        autonomous.wait_until_full(1, 10.0),
        Err(RenderSettleError::WrongDrivePolicy),
    );
    autonomous.shutdown();

    let Some(mut explicit) = spawn_explicit_offscreen_host() else {
        return;
    };
    let cancellation = explicit.cancellation_handle();
    cancellation.request_cancel();
    cancellation.wait_until_quiescent();
    assert!(cancellation.is_cancelled());
    assert_eq!(
        explicit.wait_until_full(1, 10.0),
        Err(RenderSettleError::Cancelled)
    );
    assert_eq!(explicit.set_background(0, 0, 1), Err(HostDead));
    explicit.shutdown();
}

#[test]
fn guarded_frame_panic_releases_barrier_reports_host_dead_and_joins() {
    let Some(mut host) = spawn_panicking_explicit_offscreen_host() else {
        eprintln!("guarded_frame_panic: no Metal device; skipping");
        return;
    };
    let cancellation = host.cancellation_handle();
    assert_eq!(host.apply_deltas(tiny_scene_delta()).unwrap(), 0);
    host.set_background(0, 0, 1).unwrap();

    assert_eq!(
        host.wait_until_full(2, 100.0),
        Err(RenderSettleError::HostDead),
    );
    cancellation.wait_until_quiescent();
    assert!(!host.is_alive());
    assert_eq!(host.set_background(0, 0, 1), Err(HostDead));
    host.shutdown();
    host.shutdown();
}

// ──────────────────── TASK 7: export-parity + error semantics ────────────────
//
// The native analog of `tests/wasm_exports_consistency.rs`: call every export
// that HAS a `Msg` twin once against a live host and assert it doesn't wedge the
// thread, plus the wasm error-code contract for `apply_deltas` and the dead-host
// `HostDead` path. The twin-less exports (see `native_api::messages` module doc:
// `init_gl` / `reinit_gl` / `render` / the `*_len` companions / the
// `unregister_font` no-op) have no host method to exercise here.

#[test]
fn host_export_parity_smoke() {
    let Some(mut host) = spawn_offscreen_host() else {
        eprintln!("host_export_parity_smoke: no Metal device; skipping");
        return;
    };

    // Apply a scene so the read-backs below drive a real render-until-Full.
    assert_eq!(host.apply_deltas(tiny_scene_delta()).unwrap(), 0);

    // ── every void setter, once ──────────────────────────────────────────────
    host.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0)
        .unwrap();
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    host.set_chrome(Vec::new()).unwrap(); // empty buf clears chrome
    host.set_fast_mode(true).unwrap();
    host.clear_fast_mode().unwrap();
    host.set_debug_tiles(true).unwrap();
    host.set_debug_tiles(false).unwrap();
    host.set_phantom_check(true).unwrap();
    host.set_phantom_check(false).unwrap();
    host.set_modifier(1, 5.0, 5.0).unwrap();
    host.set_modifier_box(1, 0.0, 0.0, 40.0, 40.0, 0.0).unwrap();
    host.set_modifier_corner(1, [2.0, 2.0, 2.0, 2.0]).unwrap();
    host.clean_modifiers().unwrap();

    // ── font channel: garbage TTF bytes are TOLERATED (the decode fails and is
    // dropped — never a panic), mirroring the wasm path. The host must stay live. ─
    host.register_font(7, vec![0xAB; 32], 400, 0, 0).unwrap();
    assert!(
        host.is_alive(),
        "a bad-font register must not kill the host"
    );

    // ── asset channel ────────────────────────────────────────────────────────
    host.register_asset(1, vec![0x89, 0x50, 0x4E, 0x47])
        .unwrap(); // PNG-ish stub
    host.unregister_asset(1).unwrap();
    // 2×2 opaque-white RGBA raster (w*h*4 = 16 bytes).
    host.register_asset_rgba(2, vec![0xFF; 16], 2, 2).unwrap();

    // ── resize the on-screen surface (offscreen rebuild) → 0 ok ───────────────
    assert_eq!(host.resize_surface(300, 300).unwrap(), 0);

    // ── telemetry read-backs ─────────────────────────────────────────────────
    let _layers = host.saved_layer_count().unwrap(); // any value; just exercises it
    let metrics = host.read_frame_metrics().unwrap();
    assert_eq!(
        metrics.len(),
        308,
        "frame-metrics buffer is the fixed 308-byte wire"
    );

    // ── text read-backs on a MISSING id → documented wasm miss conventions ────
    let missing = 999u32;
    assert_eq!(host.caret_rect_for(missing, 0).unwrap(), [0.0, 0.0, 0.0]);
    assert_eq!(host.text_extents(missing).unwrap(), [0.0, 0.0]);
    assert_eq!(host.pm_pos_at_point(missing, 1.0, 1.0).unwrap(), 0);
    assert!(host.text_layout_snapshot(missing).unwrap().is_empty());
    // A live-host `selection_rects_for` miss returns the 4-byte count-0 list
    // (`[0,0,0,0]`), the same shape a hit produces (a length-prefixed rect list) —
    // NOT an empty Vec. (The empty-Vec miss is the wasm None-STATE path, which a
    // live host never hits.)
    assert_eq!(
        host.selection_rects_for(missing, 0, 1).unwrap(),
        0u32.to_le_bytes().to_vec(),
        "selection miss = count-0 list",
    );

    // ── measure_label: the bundled Inter typeface is built into every
    // RenderState (FontStore::with_bundled), so a real single-line width comes
    // back > 0.0 (the container-label collision-avoidance read-back). ──────────
    let w = host.measure_label("Hi", 12.0).unwrap();
    assert!(
        w > 0.0,
        "bundled Inter measures a non-zero label width, got {w}"
    );

    host.shutdown();
}

#[test]
fn apply_deltas_error_codes_match_wasm_contract() {
    let Some(mut host) = spawn_offscreen_host() else {
        eprintln!("apply_deltas_error_codes_match_wasm_contract: no Metal device; skipping");
        return;
    };

    // ADAPTATION vs brief: the brief asserts `vec![0xDE, 0xAD]` → -1 "bad magic",
    // but `apply_delta_v2` checks `buf.len() < HEADER_SIZE` (12) BEFORE the magic,
    // so a 2-byte buffer is TRUNCATED (-5), not MAGIC (-1). We pin both:
    //   * a too-short buffer → -5 (Truncated), documenting the length-first order.
    assert_eq!(
        host.apply_deltas(vec![0xDE, 0xAD]).unwrap(),
        -5,
        "too short → Truncated"
    );

    //   * a full-length buffer with a corrupted magic byte → -1 (Magic).
    let mut bad_magic = tiny_scene_delta();
    bad_magic[0] ^= 0xFF; // break the 4-byte magic while keeping the length valid
    assert_eq!(host.apply_deltas(bad_magic).unwrap(), -1, "bad magic");

    // Version error: corrupt the version field (u16 LE at header offset 4) → -2.
    let mut bad_version = tiny_scene_delta();
    bad_version[4] = 0xFF; // version becomes 255 ≠ DELTA_V2_VERSION (2)
    assert_eq!(
        host.apply_deltas(bad_version).unwrap(),
        -2,
        "foreign version"
    );

    // A null/empty buffer is a benign no-op (0), same as the wasm boundary.
    assert_eq!(
        host.apply_deltas(Vec::new()).unwrap(),
        0,
        "empty buffer no-ops"
    );

    // After the errors, a BULK buffer must RECOVER the pool cleanly.
    assert_eq!(
        host.apply_deltas(tiny_scene_delta()).unwrap(),
        0,
        "BULK recovery"
    );

    host.shutdown();
}

#[test]
fn dead_host_returns_host_dead() {
    let Some(mut host) = spawn_offscreen_host() else {
        eprintln!("dead_host_returns_host_dead: no Metal device; skipping");
        return;
    };
    assert!(host.is_alive());

    // `shutdown(&mut self)` is idempotent (Task 7 API resolution) and does NOT
    // consume the handle, so post-shutdown calls can be asserted `HostDead`.
    host.shutdown();
    assert!(!host.is_alive());

    // Both a fire-and-forget and a request-reply export return HostDead now.
    assert_eq!(host.set_fast_mode(true), Err(HostDead));
    assert_eq!(host.apply_deltas(Vec::new()), Err(HostDead));
    assert_eq!(host.sample_pixels(0, 0, 1, 1), Err(HostDead));

    // A second shutdown is a harmless no-op.
    host.shutdown();
    assert!(!host.is_alive());
}
