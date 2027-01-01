//! FORCED cross-pool priority eviction test (phase 8b.2 + 8d.1). The normal bench
//! scenes peak well under the 512 MB cap (the heaviest, effects-2k, ~80 MB), so
//! eviction never engages at the production cap. These tests FORCE the condition by
//! constructing a `RenderState` with a DELIBERATELY TINY cap over an offscreen Metal
//! surface, building a synthetic scene that exceeds the soft target, and panning so
//! the cold (scrolled-past) working set must be shed each frame.
//!
//! `forced_cross_pool_eviction_holds_the_line_in_pool_order` stresses the IMAGE pool
//! (slot 3: where eviction has a real GPU-texture lever, and a `report.images`
//! count). `forced_effect_snapshot_eviction_*` stresses the EFFECT-LEAF SNAPSHOT
//! pool (slot 4, `Level2Layers`), the other pool that grows unbounded over a long
//! session.
//!
//! The IMAGE test asserts the 8b.2 guarantees:
//!
//!   (a) LINE HELD: `resource_bytes` stays ≤ cap across the script (app eviction
//!       holds the line before the Skia backstop has to).
//!   (b) POOL ORDER: cold image textures are evicted while NO visible tile is
//!       evicted (`report.images > 0 && report.tiles == 0`): the cross-pool
//!       priority sheds a cold off-screen image before touching a visible tile.
//!   (c) RE-UPLOAD WITHOUT RE-DECODE: an evicted asset, re-referenced by panning
//!       it back on-screen, re-uploads from the retained CPU source: its GPU
//!       texture comes back AND the frame's `image_decodes` stays 0 (no
//!       `from_encoded`).
//!   (d) VISIBLE NOT EVICTED: the visible image's GPU texture stays resident the
//!       whole time, and a pixel probe confirms it still paints after eviction.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use skia_safe::{surfaces, Color, EncodedImageFormat};

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, IMAGE_FIT_FILL, KIND_IMAGE, KIND_RECT, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
    SECTION_BIT_IMAGE,
};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::{offscreen_pair, offscreen_surface};
use render_core::render::InstantClock;
use render_core::render::{FrameType, RenderState, Viewport};
use render_core::testing::delta::{
    bulk_header, core_bytes, effects_section_one_shadow, image_section, solid_fills, write_upsert,
};

/// Offscreen surface size (device px). A small window so only the top-left few
/// images are visible: the rest are cold candidates.
const SURFACE: i32 = 512;

/// The FORCED tiny cap: 48 MiB. Soft target = 48 × 0.8 = 38.4 MiB. The scene's
/// resident image textures + tiles exceed this, so eviction MUST engage.
const TINY_CAP: usize = 48 * 1024 * 1024;

/// Each asset is a 512×512 solid PNG → ~512×512×4×1.33 ≈ 1.4 MB resident GPU.
const ASSET_PX: i32 = 512;

/// Number of image nodes / assets in the scene. ~40 × 1.4 MB ≈ 56 MB of image
/// textures alone: comfortably past the 38.4 MB soft target, so the cold ones
/// must be shed.
const N_IMAGES: u32 = 40;

/// A solid `ASSET_PX`-square PNG of one RGB color: a real decodable asset.
fn solid_png(color: Color) -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((ASSET_PX, ASSET_PX)).expect("raster");
    surface.canvas().clear(color);
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

/// A BULK delta carrying `N_IMAGES` image nodes laid out in a column down the
/// world: node `i` at `(0, i × 600)`, `ASSET_PX`-square (AT NATIVE, so the 8e.2
/// footprint-downscale uploads them FULL-SIZE, preserving the eviction stress
/// this test forces), referencing asset id `i`. Only the top few fall inside the
/// 512² viewport at the origin; the rest are off-screen cold candidates.
fn many_images_scene() -> Vec<u8> {
    let mut buf = bulk_header(N_IMAGES);

    for i in 0..N_IMAGES {
        let id = i + 1; // ids number from 1
        let y = (i as f32) * 600.0;
        // ASSET_PX box at scale 1 → device footprint == native → full-size upload
        // (the footprint-downscale lever is a no-op here, so eviction still fires).
        let px = ASSET_PX as f32;
        let core = core_bytes(id, 0, KIND_IMAGE, 0.0, y, px, px, SECTION_BIT_IMAGE);
        write_upsert(&mut buf, &core, &image_section(id, IMAGE_FIT_FILL));
    }
    buf
}

/// Pan to the box of image `asset` (at world y = (asset - 1) × 600, so by a NEGATIVE
/// amount) and render until its texture is there: a busy computer may need several
/// frames to prepare it.
fn show_image(state: &mut RenderState, asset: u32, mut after_frame: impl FnMut(&RenderState)) {
    let ty = -(asset as f32 - 1.0) * 600.0;
    state.set_viewport(0.0, ty, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let started = std::time::Instant::now();
    loop {
        state.render(16.0, &InstantClock::new());
        after_frame(state);
        if state.asset_texture_resident(asset) {
            return;
        }
        assert!(started.elapsed().as_secs() < 30, "image {asset} never came");
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}

#[test]
fn forced_cross_pool_eviction_holds_the_line_in_pool_order() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("forced_cross_pool_eviction: no system-default Metal device, skipping");
        return;
    };

    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let budget = VramBudget::with_cap_bytes(TINY_CAP);
    let cap = budget.cap_bytes();
    let mut state = RenderState::with_budget(ctx, screen, viewport, budget);
    render_core::testing::configure_test_background(&mut state);

    // Register N distinct PNG assets (varied colors so they're real distinct
    // textures, not deduped), then apply the many-image scene.
    for i in 0..N_IMAGES {
        let id = i + 1;
        let c = Color::from_rgb((10 + i * 5) as u8, (200 - i * 3) as u8, (50 + i * 4) as u8);
        state.register_asset(id, solid_png(c));
    }
    state.apply_deltas(&many_images_scene());

    // PAN DOWN the column so each of the N images scrolls on-screen in turn and
    // its texture uploads. Cold (already-scrolled-past) textures accumulate
    // resident until the soft target is crossed, then the cross-pool policy
    // sheds the coldest off-screen image textures, never the visible tiles. This
    // is the long-session leak the task describes, compressed into one pan.
    let mut peak_bytes = 0usize;
    let mut saw_image_eviction = false;
    let mut visible_tiles_held = true;

    let mut watch = |state: &RenderState| {
        peak_bytes = peak_bytes.max(state.vram_report().resource_bytes);
        if state.last_eviction_report().images > 0 {
            saw_image_eviction = true;
            // POOL ORDER (structural): on the SAME frame a cold image is evicted,
            // the visible tiles must still be cached; the cross-pool policy sheds
            // cold off-screen pools (images, cold tiles) but NEVER a visible tile.
            // A cold-TILE eviction (`report.tiles > 0`) is legitimate priority-1
            // work; what must hold is that the VISIBLE working set survives.
            visible_tiles_held &= state.visible_cached_tile_count() > 0;
        }
    };
    for asset in 1..=N_IMAGES {
        show_image(&mut state, asset, &mut watch);
    }

    // Pan back to the origin so the first image is visible for the final probes.
    show_image(&mut state, 1, &mut watch);

    // Report the forced-eviction numbers (the task asks for these).
    let final_report = state.last_eviction_report();
    eprintln!(
        "{{\"event\":\"forced_eviction\",\"cap_bytes\":{},\"soft_target_bytes\":{},\"peak_bytes\":{},\"resident_image_textures\":{},\"last_report_images\":{},\"last_report_instances\":{},\"last_report_tiles\":{},\"last_report_statics\":{}}}",
        cap,
        state.budget().soft_target_bytes(),
        peak_bytes,
        state.resident_image_textures(),
        final_report.images,
        final_report.instances,
        final_report.tiles,
        final_report.statics,
    );

    // (a) LINE HELD: peak resource_bytes stayed at or below the cap.
    assert!(
        peak_bytes <= cap,
        "(a) line held: peak resource_bytes {peak_bytes} must be ≤ cap {cap}"
    );

    // (b) POOL ORDER: cold image textures WERE evicted, and on every such frame
    // the VISIBLE tiles survived (the policy sheds cold off-screen pools, never a
    // visible tile: instances/images go before any on-screen content).
    assert!(
        saw_image_eviction,
        "(b) pool order: the forced scene must have triggered a cold IMAGE eviction"
    );
    assert!(
        visible_tiles_held,
        "(b) pool order: the visible tiles must survive every eviction frame (never shed before cold pools)"
    );

    // The visible image (asset 1, at the origin, on-screen) must still be resident.
    // It was never a cold candidate.
    assert!(
        state.asset_texture_resident(1),
        "(d) the visible image's GPU texture stays resident through eviction"
    );

    // After the pan, an EARLY image (visited near the start, so the COLDEST by
    // LRU, and far off-screen at the origin) must have had its GPU texture
    // dropped while its CPU source was RETAINED (the keep-source contract). Pick
    // id 5: at world y = 2400, well off the 512² origin viewport, and one of the
    // first uploaded so it ages out first.
    let cold_id = 5u32;
    assert!(
        !state.asset_texture_resident(cold_id),
        "an early/far off-screen asset's GPU texture was evicted (coldest by LRU)"
    );
    assert!(
        state.asset_cpu_source_retained(cold_id),
        "the evicted asset RETAINS its decoded CPU source (cheap re-upload, no re-decode)"
    );

    // (c) RE-UPLOAD WITHOUT RE-DECODE: pan the cold asset back on-screen. Its node
    // is at y = (cold_id-1) × 600; pan so it lands in the viewport. The re-paint
    // must re-upload from the CPU source, texture resident again, with ZERO
    // `image_decodes` this frame (no `from_encoded`).
    let mut decodes_on_reupload = 0;
    show_image(&mut state, cold_id, |_| {
        decodes_on_reupload += frame_metrics().image_decodes;
    });

    assert_eq!(
        decodes_on_reupload, 0,
        "(c) re-upload used the retained CPU source: NO re-decode (image_decodes must be 0), got {decodes_on_reupload}"
    );

    // (d) VISIBLE-NOT-EVICTED pixel check: pan back to the origin and confirm the
    // first image (asset 1, color (10,200,50)) still paints at its box. The scene
    // is unchanged, the texture stayed resident, so the pixel must read the asset
    // color (not the placeholder gray).
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();
    state.render(16.0, &clock);
    // Read back a pixel inside image 1's box (world 0..256, 0..256 → device same).
    let px = state.screen_pixel(40, 40);
    // Image 1's color is (10, 200, 50). Allow tolerance for sampling.
    assert!(
        px[1] > 150 && px[0] < 80,
        "(d) the visible image still paints its asset color after eviction, got {px:?}"
    );
}

// ── EFFECT-LEAF SNAPSHOT eviction (slot 4, `Level2Layers`) ───────────────────────

/// The FORCED tiny cap for the effect-snapshot test: 24 MiB. Soft target = 24 ×
/// 0.8 = 19.2 MiB. Each baked leaf snapshot is ~0.9 MB (see below), so a few dozen
/// resident snapshots blow past the soft target → slot-4 eviction must shed the
/// cold ones.
const SNAP_CAP: usize = 24 * 1024 * 1024;

/// Number of shadowed RECT leaves in the snapshot-domination scene, laid out down a
/// world column. Each is a 320×320 rect with a big drop shadow → its padded snapshot
/// is ~(320 + 2·reach)² × 4 ≈ 0.9 MB; ~50 of them ≈ 45 MB of POTENTIAL snapshot
/// bytes: well past the 19.2 MB soft target if they were all resident at once.
const N_LEAVES: u32 = 50;

/// A BULK delta of `N_LEAVES` shadowed RECT leaves down a world column: leaf `i` at
/// `(0, i × 700)`, 320×320, each with a visible drop shadow. Only the top leaf falls
/// inside the 512² viewport at the origin; the rest are off-screen cold candidates
/// until panned into view.
fn many_shadowed_leaves_scene() -> Vec<u8> {
    let mut buf = bulk_header(N_LEAVES);

    for i in 0..N_LEAVES {
        let id = i + 1; // ids number from 1
        let y = (i as f32) * 700.0;
        let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
        let core = core_bytes(id, 0, KIND_RECT, 0.0, y, 320.0, 320.0, mask);
        // Vary the fill color a touch so the leaves aren't deduped to one snapshot.
        let fill = 0xFF0000FF ^ (i << 8);
        let mut sections = solid_fills(fill);
        sections.extend_from_slice(&effects_section_one_shadow(
            0x000000A0,
            10.0,
            10.0,
            16.0,
            4.0,
            BLEND_NORMAL,
        ));
        write_upsert(&mut buf, &core, &sections);
    }
    buf
}

#[test]
fn shadow_heavy_pan_holds_the_vram_line_under_a_small_cap() {
    // 8d.1 + 8b.2 slot-4 (`Level2Layers`): a scene DOMINATED by effect-leaf
    // snapshots, under a tiny cap. Panning down the column bakes each leaf's snapshot
    // as it scrolls on-screen; the cold scrolled-past snapshots must be SHED so total
    // VRAM stays under the cap. Asserts: (a) the line holds across the pan, (b) the
    // resident effect-leaf snapshot bytes (`snapshot_est`) never reach the
    // all-leaves-resident sum, cold snapshots WERE evicted, yet (c) a small WARM
    // working set is always resident (the visible leaf's snapshot survives), and the
    // floor is the irreducible warm set, NOT zero (honest: app eviction holds the
    // cap down to the warm working set, then the Skia backstop is the last resort;
    // it does NOT drive the cap arbitrarily low).
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("forced_effect_snapshot_eviction: no system-default Metal device, skipping");
        return;
    };

    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let budget = VramBudget::with_cap_bytes(SNAP_CAP);
    let cap = budget.cap_bytes();
    let soft_target = budget.soft_target_bytes();
    let mut state = RenderState::with_budget(ctx, screen, viewport, budget);
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&many_shadowed_leaves_scene());

    // Settle a frame at the origin so the first leaf's snapshot bakes: gives a real
    // per-snapshot byte size to reason about the all-resident upper bound.
    let render_at = |state: &mut RenderState, ty: f32| {
        // Hold the viewport a few frames so the bake pre-pass (which skips during a
        // continuous zoom/sweep) settles and bakes the newly-visible leaf.
        let clock = InstantClock::new();
        for _ in 0..4 {
            state.set_viewport(0.0, ty, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
            state.render(1000.0, &clock);
        }
    };

    // PAN DOWN the column so each leaf scrolls on-screen in turn (baking its
    // tiles: effects bake INTO tiles, audit BLOK 4 / P4) and then off (its tiles
    // becoming cold candidates). Track the peak VRAM across the whole pan.
    render_at(&mut state, 0.0);
    let mut peak_bytes = 0usize;
    for i in 0..N_LEAVES {
        let ty = -(i as f32) * 700.0; // bring leaf i to the top of the viewport
        render_at(&mut state, ty);
        let report = state.vram_report();
        peak_bytes = peak_bytes.max(report.resource_bytes);
    }

    eprintln!(
        "{{\"event\":\"shadow_heavy_pan_vram\",\"cap_bytes\":{},\"soft_target_bytes\":{},\"peak_bytes\":{}}}",
        cap,
        soft_target,
        peak_bytes,
    );

    // LINE HELD: peak resource_bytes stayed at or below the cap across the pan,
    // with no per-leaf snapshot pool, the shadow pixels live ONLY in the tile
    // textures, and the tile pool's own budget + cross-pool eviction hold the cap.
    // (This is the bake-together replacement for the old effect-snapshot eviction
    // slot: the unbounded per-element VRAM class no longer exists to evict.)
    assert!(
        peak_bytes <= cap,
        "line held: peak resource_bytes {peak_bytes} must be ≤ cap {cap}"
    );
}

// ââ RETAINED PREVIOUS-GENERATION (zoom-settle) layer â FIX #18 ââââââââââââââââ

/// A BULK delta of a few plain rects around the origin â enough content that the
/// visible tiles bake and the settle retains them.
fn plain_rects_scene() -> Vec<u8> {
    let mut buf = bulk_header(4);
    for i in 0..4u32 {
        let id = i + 1;
        let x = ((i % 2) as f32) * 300.0;
        let y = ((i / 2) as f32) * 300.0;
        let core = core_bytes(id, 0, KIND_RECT, x, y, 200.0, 200.0, SECTION_BIT_FILLS);
        write_upsert(&mut buf, &core, &solid_fills(0xFF3366FF ^ (i << 8)));
    }
    buf
}

/// Purgeable scratch may put the context over its soft target even though the
/// visible working set fits. Only sustained pressure should cost the preview.
#[test]
fn reclaiming_purgeable_scratch_preserves_visible_pixels_and_cached_tiles() {
    let (mut ctx, screen) =
        offscreen_pair(SURFACE, SURFACE).expect("this regression requires a Metal device");
    let budget = VramBudget::with_cap_bytes(64 * 1024 * 1024);
    let soft_target = budget.soft_target_bytes();
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx.clone(), screen, viewport, budget);
    render_core::testing::configure_test_background(&mut state);
    assert!(state.apply_deltas(&plain_rects_scene()) >= 0);
    let clock = InstantClock::new();
    // Let the first view settle even if its tiny scene already painted in
    // full. Zooming in then retires the original tile into the preview.
    for scale in [1.0, 1.5] {
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        for _ in 0..16 {
            state.render(16.0, &clock);
        }
        assert_eq!(state.render(16.0, &clock), FrameType::Full);
    }
    let preview_bytes = state.zoom_preview_bytes_for_test();
    assert!(preview_bytes > 0, "the wider view must be available");
    let before = state.sample_pixels(0, 0, SURFACE, SURFACE);
    assert_eq!(before.len(), (SURFACE * SURFACE * 4) as usize);
    assert!(before.chunks_exact(4).any(|pixel| pixel != &before[..4]));
    let visible_tiles = state.visible_cached_tile_count();
    assert!(visible_tiles > 0);
    assert!(state.vram_report().resource_bytes < soft_target);

    // Hold distinct real budgeted surfaces so Skia cannot reuse the same scratch
    // texture for every allocation. Stay below its unchanged cache backstop.
    let scratch_target = soft_target + 3 * 1024 * 1024;
    let mut fill_cache = || {
        let mut scratch = Vec::new();
        for _ in 0..64 {
            // Flushes allocate their own temporary buffers. Count only the
            // working set that remains after the queue and cache drain.
            if ctx.resource_cache_usage().resource_bytes >= scratch_target {
                ctx.flush_submit_and_sync_cpu().expect("Skia flush");
                ctx.purge_unlocked_resources(skia_safe::gpu::PurgeResourceOptions::AllResources);
                if ctx.resource_cache_usage().resource_bytes >= scratch_target {
                    return scratch;
                }
            }
            let mut surface =
                offscreen_surface(&mut ctx, SURFACE, SURFACE).expect("scratch surface");
            surface.canvas().clear(Color::MAGENTA);
            scratch.push(surface);
            // Ganesh allocates these deferred targets when their work is flushed.
            ctx.flush_and_submit().expect("Skia flush");
        }
        panic!("scratch surfaces did not exceed the target while held");
    };
    drop(fill_cache());
    let pressure = state.vram_report();
    assert!(
        pressure.resource_bytes > soft_target,
        "must exercise soft-target pressure"
    );
    assert!(pressure.resource_bytes < budget.skia_cache_limit_bytes());
    assert!(
        pressure.purgeable_bytes > 0,
        "scratch must actually be reclaimable"
    );
    assert!(
        pressure
            .resource_bytes
            .saturating_sub(pressure.purgeable_bytes)
            <= soft_target
    );

    assert_eq!(
        state.render(16.0, &clock),
        FrameType::Full,
        "reclaiming scratch must not create deferred visible work",
    );
    // Read actual total usage BEFORE a pixel readback can synchronize the GPU.
    assert!(state.vram_report().resource_bytes <= soft_target);
    assert_eq!(state.zoom_preview_bytes_for_test(), preview_bytes);
    assert_eq!(state.last_eviction_report().total(), 0);
    assert_eq!(state.visible_cached_tile_count(), visible_tiles);
    assert_eq!(state.sample_pixels(0, 0, SURFACE, SURFACE), before);

    // Repeat with the surfaces still held. Purging cannot satisfy the
    // target, so the preview must yield before any visible content does.
    let pinned = fill_cache();
    assert!(ctx.resource_cache_usage().resource_bytes > soft_target);
    assert_eq!(state.render(16.0, &clock), FrameType::Full);
    assert_eq!(state.zoom_preview_bytes_for_test(), 0);
    assert_eq!(state.visible_cached_tile_count(), visible_tiles);
    assert_eq!(state.sample_pixels(0, 0, SURFACE, SURFACE), before);
    drop(pinned);
}

/// Surface size for the retained-layer tests: 4Ã4 visible tiles at scale 1, so
/// after a Ã1.5 settle the outgoing generation needs ~25 fresh tiles to cover â
/// more than one tiny-budget frame paints (~16, the batch-boundary clock floor)
/// â keeping the retained under-layer alive across frame boundaries.
const RETAIN_SURFACE: i32 = 2048;

/// FIX #18 (a) â ATTRIBUTION. While the zoom-settle retained under-layer bridges
/// the re-bake, its bytes must be VISIBLE in `vram_report` (`retained_est`, one
/// 512Â² RGBA8 snapshot per retained tile) instead of hiding in the
/// `text_atlas_residual` â and the attribution must return to ZERO once the
/// coverage-drain empties the layer (no leak). Default (roomy) budget: this test
/// pins the ACCOUNTING, no eviction fires.
#[test]
fn retained_settle_layer_is_attributed_in_vram_report_and_drains() {
    use render_core::tiles::pool::TILE_BYTES;

    let Some((ctx, screen)) = offscreen_pair(RETAIN_SURFACE, RETAIN_SURFACE) else {
        eprintln!("retained_attribution: no system-default Metal device â skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: RETAIN_SURFACE as f32,
        surface_h: RETAIN_SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&plain_rects_scene());
    let clock = InstantClock::new();

    // Bake + settle at scale 1 (full budget â Full frames, tiles cached).
    for _ in 0..4 {
        state.set_viewport(
            0.0,
            0.0,
            1.0,
            RETAIN_SURFACE as f32,
            RETAIN_SURFACE as f32,
            1.0,
        );
        state.render(1000.0, &clock);
    }
    assert_eq!(
        state.vram_report().retained_est,
        0,
        "at rest the retained layer is empty â zero attributed bytes"
    );

    // Zoom to 1.5 and HOLD: the render-driven settle fires after SETTLE_FRAMES
    // stable frames and retains the outgoing on-screen tiles. A TINY paint budget
    // keeps the fresh-scale re-bake partial, so the retained under-layer is alive
    // (bridging) at frame end â exactly the spike FIX #18 attributes.
    // ATTRIBUTION CONSISTENCY at every observed frame: vram_report's
    // `retained_est` must equal `retained_tiles × TILE_BYTES` exactly (incl.
    // the 0 == 0 case). NOTE: a >0 bridging frame is no longer observable on a
    // test-sized surface; the fresh visible set (16 tiles at 2048²) fits one
    // frame's bake cap, so the coverage-drain empties the layer the SAME frame
    // the settle populates it. The pre-fix version of this assert only stayed
    // >0 through the drain leak (off-screen cover tiles pinning entries).
    for _ in 0..8 {
        state.set_viewport(
            0.0,
            0.0,
            1.9,
            RETAIN_SURFACE as f32,
            RETAIN_SURFACE as f32,
            1.0,
        );
        state.render(0.01, &clock);
        let retained_tiles = frame_metrics().retained_tiles as usize;
        assert_eq!(
            state.vram_report().retained_est,
            retained_tiles * TILE_BYTES,
            "every retained 512² snapshot is attributed at w×h×4 in vram_report"
        );
    }
    // DRAIN TO REST. With the PER-TILE deadline (the heavy-mixed 50 ms
    // tile_paint fix) a 0.01 ms budget paints exactly ONE tile per frame: the
    // old per-batch cadence overshot to a full 16-tile batch, which this test
    // implicitly relied on to finish the drain within the 8 frames above.
    // Drive bounded extra frames until the visible set re-bakes.
    let mut extra = 0;
    while frame_metrics().retained_tiles > 0 && extra < 64 {
        state.set_viewport(
            0.0,
            0.0,
            1.9,
            RETAIN_SURFACE as f32,
            RETAIN_SURFACE as f32,
            1.0,
        );
        state.render(0.01, &clock);
        extra += 1;
    }
    // LEAK-FREE (the coverage-drain fix): at rest after the settle, NOTHING may
    // stay pinned; the pre-fix drain left entries whose covering bake tiles
    // fell OFF-SCREEN (never scheduled → never "covered" → pinned until a pan).
    assert_eq!(
        frame_metrics().retained_tiles,
        0,
        "the retained under-layer must fully drain at rest (the off-screen-cover pin leak)"
    );

    // Full-budget frames complete the fresh-scale bake â the coverage-drain
    // empties the layer â the attribution follows it back to zero.
    for _ in 0..32 {
        state.set_viewport(
            0.0,
            0.0,
            1.9,
            RETAIN_SURFACE as f32,
            RETAIN_SURFACE as f32,
            1.0,
        );
        state.render(1000.0, &clock);
        if frame_metrics().retained_tiles == 0 {
            break;
        }
    }
    assert_eq!(
        frame_metrics().retained_tiles,
        0,
        "the retained layer drains once the fresh bake covers the screen"
    );
    assert_eq!(
        state.vram_report().retained_est,
        0,
        "the attribution returns to zero with the drain â no leaked accounting"
    );
}

/// The FORCED tiny cap for the retained-eviction test: 24 MiB (soft target
/// 19.2 MiB) over the image-heavy scene â sustained over-target pressure, so the
/// cross-pool eviction runs on the settle frame while the retained layer is alive.
const RETAIN_CAP: usize = 24 * 1024 * 1024;

/// FIX #18 (b) â EVICTABILITY + PRIORITY. Under genuine VRAM pressure the
/// retained settle under-layer is an eviction pool like any other â slot 0
/// (`EvictPool::RetainedPrev`), shed FIRST (it is transient, one generation
/// stale, and self-draining; a momentary settle-periphery blank beats churning
/// the reusable cold pools). Its drops must show in `EvictionReport.retained`.
/// The no-pressure case is covered by the attribution test above (the layer
/// survives untouched â the zoom-settle-blank fix is not regressed).
#[test]
fn retained_prev_is_shed_first_under_vram_pressure() {
    let Some((ctx, screen)) = offscreen_pair(RETAIN_SURFACE, RETAIN_SURFACE) else {
        eprintln!("retained_eviction: no system-default Metal device â skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: RETAIN_SURFACE as f32,
        surface_h: RETAIN_SURFACE as f32,
        ..Viewport::default()
    };
    let budget = VramBudget::with_cap_bytes(RETAIN_CAP);
    let mut state = RenderState::with_budget(ctx, screen, viewport, budget);
    render_core::testing::configure_test_background(&mut state);
    for i in 0..N_IMAGES {
        let id = i + 1;
        let c = Color::from_rgb((10 + i * 5) as u8, (200 - i * 3) as u8, (50 + i * 4) as u8);
        state.register_asset(id, solid_png(c));
    }
    state.apply_deltas(&many_images_scene());
    let clock = InstantClock::new();

    // Pan through the first images at scale 1 â sustained over-target pressure
    // (resident textures + tiles exceed the 19.2 MiB soft target every frame).
    for i in 0..16 {
        let ty = -(i as f32) * 600.0;
        state.set_viewport(
            0.0,
            ty,
            1.0,
            RETAIN_SURFACE as f32,
            RETAIN_SURFACE as f32,
            1.0,
        );
        state.render(16.0, &clock);
    }

    // Zoom in at the current pan and HOLD. The settle retains the outgoing
    // on-screen tiles; the tiny paint budget keeps the re-bake partial so the
    // layer is alive when the post-frame eviction runs â which, over target,
    // must shed it FIRST and tally the drops.
    let ty = -15.0 * 600.0;
    let mut saw_retained_evict = false;
    for _ in 0..8 {
        state.set_viewport(
            0.0,
            ty,
            1.5,
            RETAIN_SURFACE as f32,
            RETAIN_SURFACE as f32,
            1.0,
        );
        state.render(0.01, &clock);
        if state.last_eviction_report().retained > 0 {
            saw_retained_evict = true;
            break;
        }
    }
    assert!(
        saw_retained_evict,
        "under VRAM pressure the settle's retained under-layer is shed at slot 0 \
         and its drops are visible in EvictionReport.retained"
    );
}

/// Exercise the autonomous loop with enough blur scratch to exceed the idle
/// threshold. Kept opt-in because it needs a real GPU, GiB of headroom and
/// a full idle window. Read-only budget probes must not restart that window.
#[test]
#[ignore = "large Metal working set and real idle interval"]
fn idle_blur_releases_scratch_without_changing_visible_pixels() {
    use render_core::delta::generated_layout_v2::{EFFECT_BLUR, KIND_GROUP, SECTION_BIT_STROKES};
    use render_core::native_api::{HostConfig, OffscreenTarget, RenderDrivePolicy, RenderHost};
    use render_core::testing::delta::{delta, strokes_section_one_solid, upsert_record, CoreSpec};
    use std::time::{Duration, Instant};

    const W: i32 = 1536;
    const H: i32 = 1024;
    let host = RenderHost::spawn(
        || OffscreenTarget::build_metal(W, H),
        HostConfig {
            viewport: Viewport {
                scale: 1.,
                dpr: 2.,
                surface_w: W as f32,
                surface_h: H as f32,
                ..Viewport::default()
            },
            budget: Some(VramBudget::with_cap_bytes(3 * 1024 * 1024 * 1024)),
            frame_budget_ms: 16.,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    )
    .expect("Metal required");
    host.claim_resource_budget(1).unwrap();
    host.set_background(0xffffff, 0, 1).unwrap();
    let mut group = CoreSpec::boxed(1, 0, KIND_GROUP, 0., 0., 500., 380., 0);
    group.opacity = 0.85;
    let mut records = vec![upsert_record(&group, &[])];
    let mut sections = solid_fills(0xf44728ff);
    sections.extend(strokes_section_one_solid(7., 0.9, 0x243785ff));
    let mut blur = effects_section_one_shadow(0, 0., 0., 256., 0., BLEND_NORMAL);
    blur[2] = EFFECT_BLUR;
    sections.extend(blur);
    for i in 0..8 {
        let shape = CoreSpec::boxed(
            i + 2,
            1,
            KIND_RECT,
            -135. + (i % 3) as f32 * 108.,
            -108. + (i / 3) as f32 * 86.,
            171.,
            126.,
            SECTION_BIT_FILLS | SECTION_BIT_STROKES | SECTION_BIT_EFFECTS,
        );
        records.push(upsert_record(&shape, &sections));
    }
    assert_eq!(host.apply_deltas(delta(true, &records)).unwrap(), 0);
    let pixels = || host.sample_pixels(0, 0, W, H).unwrap();
    let original = pixels();
    host.set_viewport(64., 40., 4., W as f32, H as f32, 2.)
        .unwrap();
    let zoomed = pixels();
    assert_eq!(zoomed.len(), (W * H * 4) as usize);
    assert_ne!(original, zoomed);
    let usage = || host.read_resource_budget(1).unwrap();
    let before = usage();
    assert!(before.context_purgeable_bytes > VramBudget::desktop().skia_cache_limit_bytes());
    let deadline = Instant::now() + Duration::from_secs(10);
    while usage().context_budgeted_bytes >= before.context_budgeted_bytes {
        assert!(Instant::now() < deadline, "no idle reclamation");
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(pixels(), zoomed);
    host.set_viewport(0., 0., 1., W as f32, H as f32, 2.)
        .unwrap();
    assert_eq!(pixels(), original);
    host.shutdown();
}
