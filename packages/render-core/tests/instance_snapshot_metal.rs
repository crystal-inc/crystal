//! Instance (component) snapshot integration test (phase 8d.3). Drives a real
//! `RenderState` over an offscreen Metal surface with a hand-built variant +
//! instances scene and asserts the zoom-stepped instance snapshot END-TO-END (the
//! unit tests cover the pool + stepped factor + draw in isolation; this proves the
//! wiring through `render`):
//!
//!   (a) COLD FRAME BAKES ONCE, SHARED: a variant referenced by TWO instances bakes
//!       its subtree EXACTLY once (`instance_rebakes == 1`, N blits), and the cached
//!       snapshot occupies VRAM (`instance_est > 0`).
//!   (b) WARM IDLE IS A HIT: a second identical render re-bakes NOTHING
//!       (`instance_rebakes == 0`); both instances blit the one cached snapshot.
//!   (c) CONTENT CHANGE RE-BAKES, touching a variant DESCENDANT invalidates the
//!       variant snapshot, so the next render re-bakes exactly it.
//!   (d) ZOOM-STEPPED IS SHARPER, settling the zoom at a 2× band re-bakes the
//!       variant at 2× the pixels (`instance_est` GROWS ~4×), so the zoomed-in
//!       instance is sharp: the C.7 flat-1.0 blur is gone. The VRAM stays budgeted.
//!   (e) GPU PIXEL EQUALITY: the snapshot-blitted INSTANCE (through the real
//!       `gpu::surfaces::render_target` + `image_snapshot` round-trip) is pixel-equal
//!       (tight tolerance) to the DIRECTLY-rendered VARIANT subtree painted live in
//!       the same frame. Proves the GPU snapshot blit (premultiply, sampling)
//!       reproduces the live variant draw.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench/eviction/effect-cache native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    KIND_FRAME, KIND_INSTANCE, KIND_RECT, KIND_TEXT, SECTION_BIT_COMPONENT_PROPS,
    SECTION_BIT_FILLS, SECTION_BIT_TEXT,
};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{
    bulk_header, header, solid_fills, write_remove, write_upsert, CoreSpec,
};

/// Offscreen surface size (device px). Holds the variant + both instances at the
/// origin so they're visible (the bake gate is visible-only).
const SURFACE: i32 = 1024;

/// The schema-generated CORE block for one node. `reserved` carries the interned variant id
/// for `KIND_INSTANCE` (0 otherwise).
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
    reserved: u32,
) -> Vec<u8> {
    CoreSpec {
        reserved,
        ..CoreSpec::boxed(id, parent, kind, x, y, w, h, mask)
    }
    .bytes()
}

const GREEN: u32 = 0x33CC66FF;
const MAGENTA: u32 = 0xCC33CCFF;
// CP-E swap targets: three visually distinct solids so a swapped nested instance
// can be told apart from the source body (green) and from each other.
const CYAN: u32 = 0x33CCCCFF;
const YELLOW: u32 = 0xCCCC33FF;
const GRAY: u32 = 0x808080FF;

/// VARIANT id 10: a 100×100 green frame with a 40×40 magenta child rect (a sharp
/// internal feature). Plus THREE instances (20, 21, 22) of variant 10: the P7
/// promotion threshold (`VARIANT_SNAPSHOT_MIN_INSTANCES` = 3), so the variant
/// snapshot-bakes and these tests exercise the bake/blit machinery (a variant
/// under the threshold paints INLINE: covered by its own tests). All fit in
/// the 1024² viewport; the asserts target instances 20/21.
fn variant_with_two_instances() -> Vec<u8> {
    let mut buf = bulk_header(5);
    let fmask = SECTION_BIT_FILLS;
    // Variant frame 10 + magenta child 11.
    write_upsert(
        &mut buf,
        &core_bytes(10, 0, KIND_FRAME, 0.0, 0.0, 100.0, 100.0, fmask, 0),
        &solid_fills(GREEN),
    );
    write_upsert(
        &mut buf,
        &core_bytes(11, 10, KIND_RECT, 50.0, 50.0, 40.0, 40.0, fmask, 0),
        &solid_fills(MAGENTA),
    );
    // Two instances of variant 10 (reserved = 10), apart.
    write_upsert(
        &mut buf,
        &core_bytes(20, 0, KIND_INSTANCE, 200.0, 200.0, 100.0, 100.0, 0, 10),
        &[],
    );
    write_upsert(
        &mut buf,
        &core_bytes(21, 0, KIND_INSTANCE, 400.0, 400.0, 100.0, 100.0, 0, 10),
        &[],
    );
    write_upsert(
        &mut buf,
        &core_bytes(22, 0, KIND_INSTANCE, 600.0, 600.0, 100.0, 100.0, 0, 10),
        &[],
    );
    buf
}

/// An INCREMENTAL delta that recolors the variant's magenta CHILD (id 11) to green:
/// a content change in the variant SUBTREE, which must invalidate variant 10's
/// snapshot so the next render re-bakes it.
fn recolor_variant_child() -> Vec<u8> {
    let mut buf = header(1, 0); // one incremental record
    write_upsert(
        &mut buf,
        &core_bytes(
            11,
            10,
            KIND_RECT,
            50.0,
            50.0,
            40.0,
            40.0,
            SECTION_BIT_FILLS,
            0,
        ),
        &solid_fills(GREEN),
    );
    buf
}

/// An INCREMENTAL delta REMOVING the variant's magenta child (id 11): deleting
/// content inside a variant, which must invalidate variant 10's snapshot AND repaint
/// its instances.
fn remove_variant_child() -> Vec<u8> {
    let mut buf = header(1, 0); // one incremental record
    write_remove(&mut buf, 11);
    buf
}

/// One screen pixel (device coords) from a full unpremultiplied RGBA8888 read-back.
fn px(full: &[u8], x: usize, y: usize) -> (u8, u8, u8, u8) {
    let i = (y * SURFACE as usize + x) * 4;
    (full[i], full[i + 1], full[i + 2], full[i + 3])
}

/// Variant 10 (green frame + magenta child 11) + ONE instance FAR from it: instance
/// 20 at (700,700) lands in tile (1,1) while the variant sits in tile (0,0). So
/// dirtying the variant's tile does NOT incidentally re-bake the instance: only an
/// explicit variant→instance invalidation does. (The shared `variant_with_two_instances`
/// places its instances at (200,200)/(400,400), the SAME tile (0,0) as the variant, so
/// a variant edit re-bakes them by accident; it can't isolate the #2 bug.)
fn variant_with_distant_instance() -> Vec<u8> {
    let mut buf = bulk_header(3);
    let fmask = SECTION_BIT_FILLS;
    write_upsert(
        &mut buf,
        &core_bytes(10, 0, KIND_FRAME, 0.0, 0.0, 100.0, 100.0, fmask, 0),
        &solid_fills(GREEN),
    );
    write_upsert(
        &mut buf,
        &core_bytes(11, 10, KIND_RECT, 50.0, 50.0, 40.0, 40.0, fmask, 0),
        &solid_fills(MAGENTA),
    );
    write_upsert(
        &mut buf,
        &core_bytes(20, 0, KIND_INSTANCE, 700.0, 700.0, 100.0, 100.0, 0, 10),
        &[],
    );
    buf
}

/// Render once at the given scale, holding it fixed long enough to SETTLE so the
/// debounced bake step is the band of `scale` (the snapshot pre-pass bakes only on
/// a settled band). `SETTLE_FRAMES` is 4, so we drive a few identical viewport +
/// render passes to cross the settle threshold and trigger the band re-tile.
fn render_settled(state: &mut RenderState, scale: f32) {
    let clock = InstantClock::new();
    for _ in 0..8 {
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
    }
}

#[test]
fn shared_snapshot_matches_live_pixels_and_rebakes_only_on_content_change() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance_snapshot: no system-default Metal device, skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    // Roomy cap so the snapshot is never evicted. This test isolates bake/hit.
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&variant_with_two_instances());

    // (a) COLD FRAME: the variant referenced by TWO instances bakes EXACTLY ONCE
    // (shared snapshot), and occupies VRAM. We render a single cold frame first
    // (the first frame is allowed through the mid-sweep gate).
    let clock = InstantClock::new();
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);
    let cold = frame_metrics();
    assert_eq!(
        cold.instance_rebakes, 1,
        "two instances of ONE variant bake the variant exactly once (shared), got {}",
        cold.instance_rebakes
    );
    let est_step1 = state.vram_report().instance_est;
    assert!(est_step1 > 0, "the shared variant snapshot occupies VRAM");
    // SHARING: instance_est is ONE variant's snapshot (100×100×4 = 40000), not two.
    assert_eq!(
        est_step1,
        100 * 100 * 4,
        "exactly one shared snapshot, not per-instance"
    );

    let full = state.read_screen_rgba_for_test();
    assert!(!full.is_empty(), "screen read-back succeeded");

    // The variant subtree is drawn directly at device (0,0); instance 20 blits the
    // snapshot at device (200,200). Both are 100×100 boxes over the clear color.
    let live_variant = sub_region(&full, 0, 0, 100);
    let blit_instance = sub_region(&full, 200, 200, 100);

    // Tight tolerance: the snapshot is baked at device factor 1.0 (one snapshot pixel
    // per local unit), so the blit is a 1:1 copy of the live variant draw; the soft
    // edges of the magenta child may differ by ≤2 in a few channels (GPU resample).
    assert_rgba_close(&blit_instance, &live_variant, 2, 0.01);

    // (b) WARM IDLE: identical render → the variant is a cache HIT, nothing re-bakes.
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);
    let warm = frame_metrics();
    assert_eq!(
        warm.instance_rebakes, 0,
        "warm idle frame blits the shared snapshot: no re-bake, got {}",
        warm.instance_rebakes
    );
    assert_eq!(
        state.vram_report().instance_est,
        est_step1,
        "warm frame holds the same shared snapshot (no churn)"
    );

    // (c) CONTENT CHANGE: recolor the variant's CHILD → the variant snapshot is
    // invalidated (ancestor walk), so the next render re-bakes exactly it.
    state.apply_deltas(&recolor_variant_child());
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);
    let after_touch = frame_metrics();
    assert_eq!(
        after_touch.instance_rebakes, 1,
        "a variant-descendant content change re-bakes the variant once, got {}",
        after_touch.instance_rebakes
    );
}

/// Compare at the exact same placement. A single reference always draws
/// directly, including between pixels and across a tile boundary.
#[test]
fn repeated_components_match_the_live_walk_at_each_pixel_phase() {
    for (width, scale, off) in [
        (100.0, 2.0, 0.3),
        (100.0, 4.0, 0.3),
        (100.0, 1.73, 0.3),
        (100.0, 0.73, 0.3),
        (100.0, 0.5, 0.3),
        (1440.0, 4.0, 0.0),
    ] {
        // Far enough apart that no view shows two of them.
        let instances = [
            (0.0, 4000.0),
            (500.0 + off, 8000.0 + 2.0 * off),
            (1000.0 + 3.0 * off, 12_000.0 + off),
        ];
        let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
            eprintln!("instance_snapshot: no system-default Metal device, skipping");
            return;
        };
        let mut scene = bulk_header(24);
        write_upsert(
            &mut scene,
            &core_bytes(
                10,
                0,
                KIND_FRAME,
                0.0,
                0.0,
                width,
                100.0,
                SECTION_BIT_FILLS,
                0,
            ),
            &solid_fills(GREEN),
        );
        // Two-pixel lines, five apart: what thinning out or stretching breaks first.
        for line in 0..20 {
            let x = 3.0 + 5.0 * line as f32;
            write_upsert(
                &mut scene,
                &core_bytes(
                    30 + line,
                    10,
                    KIND_RECT,
                    x,
                    10.0,
                    2.0,
                    80.0,
                    SECTION_BIT_FILLS,
                    0,
                ),
                &solid_fills(MAGENTA),
            );
        }
        let mut single = bulk_header(22);
        single.extend_from_slice(&scene[bulk_header(0).len()..]);
        for (id, (x, y)) in (60..).zip(instances) {
            write_upsert(
                &mut scene,
                &core_bytes(id, 0, KIND_INSTANCE, x, y, width, 100.0, 0, 10),
                &[],
            );
        }
        let mut state = RenderState::with_budget(
            ctx,
            screen,
            Viewport {
                scale,
                dpr: 1.0,
                surface_w: SURFACE as f32,
                surface_h: SURFACE as f32,
                ..Default::default()
            },
            VramBudget::desktop(),
        );
        render_core::testing::configure_test_background(&mut state);
        assert_eq!(state.apply_deltas(&scene), 0);
        let clock = InstantClock::new();
        // The component's corner next to (100, 100) on screen, the view on whole pixels.
        let view_of = |state: &mut RenderState, (x, y): (f32, f32)| {
            let at = |world: f32| (100.0 - world * scale).round() / scale;
            for _ in 0..8 {
                state.set_viewport(at(x), at(y), scale, SURFACE as f32, SURFACE as f32, 1.0);
                state.render(1000.0, &clock);
            }
            state.read_screen_rgba_for_test()
        };
        for place in instances {
            let actual = view_of(&mut state, place);
            let mut reference_scene = single.clone();
            write_upsert(
                &mut reference_scene,
                &core_bytes(60, 0, KIND_INSTANCE, place.0, place.1, width, 100., 0, 10),
                &[],
            );
            let (ctx, screen) = offscreen_pair(SURFACE, SURFACE).unwrap();
            let mut direct = RenderState::with_budget(
                ctx,
                screen,
                Viewport {
                    scale,
                    dpr: 1.,
                    surface_w: SURFACE as f32,
                    surface_h: SURFACE as f32,
                    ..Default::default()
                },
                VramBudget::desktop(),
            );
            render_core::testing::configure_test_background(&mut direct);
            assert_eq!(direct.apply_deltas(&reference_scene), 0);
            let expected = view_of(&mut direct, place);
            assert_eq!(direct.vram_report().instance_est, 0);
            let worst = expected
                .iter()
                .zip(&actual)
                .map(|(a, b)| a.abs_diff(*b))
                .max()
                .unwrap();
            assert!(
                worst == 0,
                "{width} wide at {scale}, copied to {place:?}: {worst} of 255 off its source"
            );
        }
    }
}

#[test]
fn instance_snapshot_is_sharper_when_zoomed_in() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance_snapshot_sharpness: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_with_two_instances());

    // Settle at scale 1.0 → the variant snapshot bakes at the 1× band (100×100×4).
    render_settled(&mut state, 1.0);
    let est_1x = state.vram_report().instance_est;
    assert_eq!(
        est_1x,
        100 * 100 * 4,
        "1× band: one snapshot pixel per local unit"
    );

    // Settle at scale 2.0 → the band re-tiles to 2×, so the variant re-bakes at 2×
    // the pixels (200×200×4 = 4× the bytes). THIS is the 8d.3 sharpness fix: the
    // zoomed-in instance now has 4× the snapshot pixels instead of the flat-1.0
    // upscale (blurry). The bake stays under the 4096² cap.
    render_settled(&mut state, 2.0);
    let est_2x = state.vram_report().instance_est;
    assert_eq!(
        est_2x,
        200 * 200 * 4,
        "2× band bakes the variant at 2× the pixels (sharp), got {est_2x} want {}",
        200 * 200 * 4
    );
    assert!(
        est_2x > est_1x,
        "zoomed-in snapshot has MORE pixels than the flat 1× baseline. It's sharper"
    );

    // VRAM stays budgeted (the higher-res snapshot is still well under the cap).
    let report = state.vram_report();
    assert!(
        report.resource_bytes <= VramBudget::desktop().cap_bytes(),
        "instance-scene VRAM stays under the budget cap"
    );
}

/// INTRA-BAND sharpness (the reported instances-1k "sharpness pulsing"). Tiles
/// bake at the EXACT settled scale after a settle re-tile, but a snapshot baked
/// at the quantized ladder band is stretched to the live scale, at a settled
/// zoom of 1.5 a band-1.0 snapshot is upscaled 1.5× and visibly soft against
/// pixel-exact tiles, snapping sharp only at the 2.0 band crossing. A settled
/// intra-band zoom must bake the variant at the EXACT settled scale, exactly
/// like tiles: 100×100 local at settled 1.5 → 150×150 snapshot pixels.
#[test]
fn instance_snapshot_bakes_at_the_exact_settled_scale_within_a_band() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance_snapshot_intra_band: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_with_two_instances());

    // Settle INSIDE the [1.0, 2.0) ladder band. The snapshot must match the
    // settled scale (150×150×4 bytes), not the band anchor (100×100×4).
    render_settled(&mut state, 1.5);
    let est = state.vram_report().instance_est;
    assert_eq!(
        est,
        150 * 150 * 4,
        "settled 1.5× must bake the variant at the EXACT settled scale \
         (150×150×4 = {}), got {est}: a band-anchor bake leaves the instance \
         soft against pixel-exact tiles until the next band crossing",
        150 * 150 * 4
    );
}

/// Slice an `r`×`r` square sub-region out of a full-screen unpremultiplied
/// RGBA8888 read-back (`SURFACE`-wide), with its top-left at device `(ox, oy)`.
/// Returns the region row-major, one `[r·r·4]` buffer, for direct pixel compare.
fn sub_region(full: &[u8], ox: usize, oy: usize, r: usize) -> Vec<u8> {
    let stride = SURFACE as usize * 4;
    let mut out = Vec::with_capacity(r * r * 4);
    for row in 0..r {
        let start = (oy + row) * stride + ox * 4;
        out.extend_from_slice(&full[start..start + r * 4]);
    }
    out
}

/// Channel-by-channel closeness over two equal-length raw RGBA buffers: the SAME
/// comparison `render_core::testing::assert_image_close` runs, on the already-decoded
/// GPU read-back regions. Fails if more than `max_frac` of channels differ by > `tol`.
fn assert_rgba_close(actual: &[u8], expected: &[u8], tol: u8, max_frac: f64) {
    assert_eq!(
        actual.len(),
        expected.len(),
        "rgba regions differ in length"
    );
    assert!(!actual.is_empty(), "empty rgba region");
    let diff = actual
        .iter()
        .zip(expected.iter())
        .filter(|(a, e)| a.abs_diff(**e) > tol)
        .count();
    let frac = diff as f64 / actual.len() as f64;
    assert!(
        frac <= max_frac,
        "instance snapshot blit vs live variant differ: {frac:.5} of channels exceed tol {tol} (max {max_frac:.5})"
    );
}

#[test]
fn editing_a_variant_repaints_its_on_screen_instances() {
    // BUG #2: editing a variant's child re-bakes the shared snapshot, but the INSTANCE
    // nodes' cached tiles were never re-dirtied → they kept blitting the OLD snapshot.
    // The existing content-change test only asserts `instance_rebakes == 1`; it never
    // reads instance pixels, which is exactly why this slipped through.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance edit repaint: no Metal device, skipping");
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
    state.apply_deltas(&variant_with_distant_instance());
    let clock = InstantClock::new();
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);

    // Instance 20 (world 700,700, a DIFFERENT tile from the variant) blits the variant
    // snapshot: green body with the magenta child at variant-local (50,50)-(90,90) →
    // device (750,750)-(790,790).
    let before = px(&state.read_screen_rgba_for_test(), 770, 770);
    assert!(
        before.0 > 150 && before.2 > 150 && before.1 < 120,
        "precondition: instance 20's child region is MAGENTA, got {before:?}"
    );

    // Recolor the variant's child to GREEN → the instance's child region must follow.
    state.apply_deltas(&recolor_variant_child());
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);
    let after = px(&state.read_screen_rgba_for_test(), 770, 770);
    assert!(
        after.1 > 150 && after.0 < 120 && after.2 < 120,
        "editing the variant must REPAINT the instance: its child region should be GREEN \
         now, got {after:?} (stale magenta = the instance tile was never re-rastered)"
    );
}

#[test]
fn deleting_inside_a_variant_repaints_its_on_screen_instances() {
    // BUG #3: deleting a node inside a variant didn't even invalidate the variant
    // snapshot (`invalidated_variant_ids` broke on the already-gone removed id), so
    // every instance kept showing the deleted element.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance delete repaint: no Metal device, skipping");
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
    state.apply_deltas(&variant_with_distant_instance());
    let clock = InstantClock::new();
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);

    // Instance 20 (world 700,700), a DIFFERENT tile from the variant, so a stale blit
    // can only come from a stale SNAPSHOT, not from a missed tile dirty.
    let before = px(&state.read_screen_rgba_for_test(), 770, 770);
    assert!(
        before.0 > 150 && before.2 > 150 && before.1 < 120,
        "precondition: instance 20's child region is MAGENTA, got {before:?}"
    );

    // DELETE the variant's child → the instance must stop showing it (green body fills in).
    state.apply_deltas(&remove_variant_child());
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);
    let after = px(&state.read_screen_rgba_for_test(), 770, 770);
    assert!(
        after.1 > 150 && after.0 < 120,
        "deleting inside the variant must REPAINT the instance to the GREEN body, got \
         {after:?} (stale magenta = the variant snapshot was never invalidated)"
    );
}

/// THIRTEEN distinct variants (> MAX_SNAPSHOT_BAKES_PER_FRAME = 12), each a solid
/// GREEN 60×60 rect, with ONE on-screen instance apiece in a 4-column grid. The cold
/// frame can only bake 12 variant snapshots (the 13th is DEFERRED to a later frame)
/// so this forces the budget-deferred snapshot path the test exercises. The variant
/// roots all sit at the origin (drawn directly there, overlapping; the snapshot cancels
/// their position): the test reads only the spread-out INSTANCE grid.
fn thirteen_variants_with_instances() -> Vec<u8> {
    let mut buf = bulk_header(26); // 13 variants + 13 instances
    let fmask = SECTION_BIT_FILLS;
    for i in 0..13u32 {
        let vid = 100 + i; // variant root id
        let iid = 200 + i; // instance id
                           // Variant root: a 60×60 green rect at the origin. Its position is irrelevant to
                           // the snapshot (the base matrix cancels x,y). It only needs to exist so the
                           // variant id resolves.
        write_upsert(
            &mut buf,
            &core_bytes(vid, 0, KIND_RECT, 0.0, 0.0, 60.0, 60.0, fmask, 0),
            &solid_fills(GREEN),
        );
        // Instance in a 4-col grid within world (0..360)².
        let col = (i % 4) as f32;
        let row = (i / 4) as f32;
        write_upsert(
            &mut buf,
            &core_bytes(
                iid,
                0,
                KIND_INSTANCE,
                col * 110.0,
                row * 110.0,
                60.0,
                60.0,
                0,
                vid,
            ),
            &[],
        );
    }
    buf
}

#[test]
fn all_instances_render_when_variants_exceed_the_per_frame_bake_budget() {
    // BUG #1-instance (deferred-bake repaint). A page with MORE on-screen component
    // instances than MAX_SNAPSHOT_BAKES_PER_FRAME (12) can only bake 12 variant
    // snapshots on the cold frame: the 13th is DEFERRED to a later frame. The deferred
    // variant's instance is painted BLANK on the cold frame (no snapshot yet); when the
    // snapshot finally bakes a frame later, the instance's tile is already clean, so
    // pre-fix it was NEVER re-dirtied → the instance stayed permanently BLANK. The fix
    // re-dirties the instances of any variant that (re)bakes, so its tile repaints with
    // the fresh snapshot. (peek_any, the sibling fix, additionally prevents a BLANK
    // during a zoom-sweep band cross by blitting the old-band snapshot: covered by the
    // snapshot_cache unit tests.)
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance budget-defer: no Metal device, skipping");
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
    state.apply_deltas(&thirteen_variants_with_instances());

    // Render until settled. The cold frame bakes 12 snapshots + defers the 13th; the
    // deferred-bake tile re-dirty repaints that instance once its snapshot lands a frame
    // later. By the end of the settle EVERY instance must be painted: pre-fix the
    // deferred one stayed background-blank forever.
    render_settled(&mut state, 1.0);

    let full = state.read_screen_rgba_for_test();
    for i in 0..13u32 {
        let cx = (i % 4) as usize * 110 + 30;
        let cy = (i / 4) as usize * 110 + 30;
        let p = px(&full, cx, cy);
        assert!(
            p.1 > 150 && p.0 < 120,
            "instance {i} never rendered: pixel {p:?} at ({cx},{cy}); a variant snapshot \
             bake deferred past the per-frame budget must still repaint its instance once \
             the bake lands"
        );
    }
}

#[test]
fn instance_snapshot_rebakes_on_zoom_settle_without_a_pan() {
    // REGRESSION (#1 settle-freeze). After a zoom the viewport events STOP (a wheel /
    // pinch gesture ends), so the event-driven `stable_frames` freezes at 0. The
    // variant-snapshot pre-pass used to gate its mid-sweep skip on `stable_frames == 0`
    // → it skipped FOREVER after a zoom-without-pan → the variant never re-baked at the
    // new band → instances stayed at the stale (or blank, on a band cross) snapshot
    // until the user panned. The settle is now render-driven (`render_settle_frames`,
    // forced awake by `retile_owed`), so the re-bake resumes with ZERO further viewport
    // events, mirroring the re-tile path's fix.
    //
    // The other instance tests pass DESPITE the bug because `render_settled` calls
    // `set_viewport` every iteration (which keeps `stable_frames` climbing). This test
    // deliberately drives `render()` with NO `set_viewport` after the zoom (exactly
    // what a real wheel-zoom-then-stop does) so it exercises the freeze.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("instance_snapshot_settle: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_with_two_instances());

    // Settle at 1×: the shared variant snapshot bakes at the 1× band (baseline).
    render_settled(&mut state, 1.0);
    assert_eq!(
        state.vram_report().instance_est,
        100 * 100 * 4,
        "1× band baseline before the zoom"
    );

    let clock = InstantClock::new();
    // ZOOM to 2× with ONE viewport event (the last wheel tick), then STOP sending
    // viewport events: the moment a wheel/pinch zoom ends.
    state.set_viewport(0.0, 0.0, 2.0, SURFACE as f32, SURFACE as f32, 1.0);

    // Drive render() with NO further set_viewport. The render-driven settle counter
    // must climb (held awake by retile_owed), fire the band re-tile, and re-bake the
    // variant at the 2× band: all with zero viewport events.
    let mut baked_without_pan = false;
    for _ in 0..12 {
        state.render(1000.0, &clock);
        if frame_metrics().instance_rebakes > 0 {
            baked_without_pan = true;
        }
    }
    assert!(
        baked_without_pan,
        "the variant snapshot must re-bake on a render-driven settle with NO pan \
         (instance_rebakes stayed 0 across the drain: the settle-freeze bug)"
    );
    assert_eq!(
        state.vram_report().instance_est,
        200 * 200 * 4,
        "after the no-pan settle the snapshot is re-baked at the sharp 2× band, got {}",
        state.vram_report().instance_est
    );
}

/// P7 INLINE FALLBACK: a variant referenced by FEWER than
/// `VARIANT_SNAPSHOT_MIN_INSTANCES` visible instances is NOT snapshot-baked;
/// its instances paint the variant subtree INLINE into the tile. Asserts BOTH
/// halves: zero snapshot bakes across the run (the promotion gate), and the
/// instance pixels ARE the variant's content (body + the sharp child feature)
/// at the instance origin; the pre-gate code would have baked (rebakes > 0);
/// pre-inline code with a gate would paint NOTHING here.
#[test]
fn under_threshold_variant_paints_inline_without_a_snapshot() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("inline_variant: no system-default Metal device, skipping");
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

    // Variant 10 (green, magenta child) + only TWO instances → below the gate.
    let mut buf = bulk_header(4);
    let fmask = SECTION_BIT_FILLS;
    write_upsert(
        &mut buf,
        &core_bytes(10, 0, KIND_FRAME, 0.0, 0.0, 100.0, 100.0, fmask, 0),
        &solid_fills(GREEN),
    );
    write_upsert(
        &mut buf,
        &core_bytes(11, 10, KIND_RECT, 50.0, 50.0, 40.0, 40.0, fmask, 0),
        &solid_fills(MAGENTA),
    );
    write_upsert(
        &mut buf,
        &core_bytes(20, 0, KIND_INSTANCE, 200.0, 200.0, 100.0, 100.0, 0, 10),
        &[],
    );
    write_upsert(
        &mut buf,
        &core_bytes(21, 0, KIND_INSTANCE, 400.0, 400.0, 100.0, 100.0, 0, 10),
        &[],
    );
    state.apply_deltas(&buf);

    let clock = InstantClock::new();
    let mut total_rebakes = 0u32;
    for _ in 0..6 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
        total_rebakes += frame_metrics().instance_rebakes;
    }
    assert_eq!(
        total_rebakes, 0,
        "a variant with 2 visible instances (< the promotion threshold) must never snapshot-bake"
    );

    let px = state.read_screen_rgba_for_test();
    let at = |x: usize, y: usize| {
        let i = (y * SURFACE as usize + x) * 4;
        [px[i], px[i + 1], px[i + 2]]
    };
    // Instance 20's body (200..300): green everywhere except the magenta child
    // (local 50..90 → world 250..290).
    let body = at(220, 220);
    assert!(
        body[1] > 180 && body[0] < 80,
        "instance body must paint the variant's green fill inline, got {body:?}"
    );
    let child = at(260, 260);
    assert!(
        child[0] > 180 && child[2] > 180 && child[1] < 80,
        "the variant's magenta child must paint inside the instance, got {child:?}"
    );
    // Instance 21 too (the inline paint runs per instance).
    let body2 = at(420, 420);
    assert!(
        body2[1] > 180 && body2[0] < 80,
        "the second instance must inline-paint as well, got {body2:?}"
    );
}

// ── B.1a: PER-INSTANCE COMPONENT-PROPERTY OVERRIDES (the crux proof) ──────────
//
// The whole point of B.1a: two instances of ONE variant, whose variant-child binds
// its VISIBILITY to a component property, render DIFFERENTLY when the instances give
// that property different values (one shows the child, one hides it) even though
// today they'd share ONE variant snapshot. And instances with IDENTICAL values still
// share ONE bake (the props_hash cache). Constants + colours are reused from above.

/// An INSTANCE componentProps section (B.1a + CP-E): a refs PREFIX (u32×3,
/// 0=unbound: an OUTER instance carries none) followed by the bool VALUES
/// (count u16 + per value `defId u32 + kind u8(=0 bool) + value u8`).
fn cp_values_bool(pairs: &[(u32, bool)]) -> Vec<u8> {
    let mut b = cp_refs(0, 0, 0);
    b.extend_from_slice(&(pairs.len() as u16).to_le_bytes());
    for (def, val) in pairs {
        b.extend_from_slice(&def.to_le_bytes());
        b.push(0); // PROP_VALUE_BOOL
        b.push(u8::from(*val));
    }
    b
}

/// An OUTER-INSTANCE componentProps section whose value is an instanceSwap REF
/// (`PropValue::Ref`): the swap TARGET (an engine-resolved default variant id).
/// Refs prefix all-unbound (outer instance), then count u16 + per value
/// `defId u32 + kind u8(=2 ref) + target u32`. CP-E.
fn cp_values_ref(pairs: &[(u32, u32)]) -> Vec<u8> {
    let mut b = cp_refs(0, 0, 0);
    b.extend_from_slice(&(pairs.len() as u16).to_le_bytes());
    for (def, target) in pairs {
        b.extend_from_slice(&def.to_le_bytes());
        b.push(2); // PROP_VALUE_REF
        b.extend_from_slice(&target.to_le_bytes());
    }
    b
}

/// A NESTED-INSTANCE componentProps section (CP-E): its `mainComponent` ref
/// (slot 2) binds it to an outer instance's INSTANCE_SWAP def, with NO own
/// values (count 0).
fn nested_instance_swap_ref(main_def: u32) -> Vec<u8> {
    let mut b = cp_refs(0, 0, main_def);
    b.extend_from_slice(&0u16.to_le_bytes()); // count 0: no own values
    b
}

/// A componentPropertyRefs block: visible / characters / mainComponent interned
/// def-ids (u32×3, 0 = unbound). The whole section for a variant-CHILD, and the
/// PREFIX of every INSTANCE section.
fn cp_refs(visible: u32, characters: u32, main: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&visible.to_le_bytes());
    b.extend_from_slice(&characters.to_le_bytes());
    b.extend_from_slice(&main.to_le_bytes());
    b
}

/// Variant 10: a 100×100 GREEN frame with a 40×40 MAGENTA child at local (30,30)
/// that binds its VISIBILITY to component-property def 1. TWO instances (< the P7
/// threshold → INLINE paint, exercising the OverrideContext lens directly):
/// 20 at (200,200) with def1 = TRUE (child SHOWN), 21 at (400,400) with def1 =
/// FALSE (child HIDDEN).
fn variant_visible_override_two_instances() -> Vec<u8> {
    let mut buf = bulk_header(4);
    write_upsert(
        &mut buf,
        &core_bytes(
            10,
            0,
            KIND_FRAME,
            0.0,
            0.0,
            100.0,
            100.0,
            SECTION_BIT_FILLS,
            0,
        ),
        &solid_fills(GREEN),
    );
    // Child 11: magenta fill + a visible ref to def 1 (fills THEN componentProps:
    // the fixed wire order).
    let mut child = solid_fills(MAGENTA);
    child.extend_from_slice(&cp_refs(1, 0, 0));
    write_upsert(
        &mut buf,
        &core_bytes(
            11,
            10,
            KIND_RECT,
            30.0,
            30.0,
            40.0,
            40.0,
            SECTION_BIT_FILLS | SECTION_BIT_COMPONENT_PROPS,
            0,
        ),
        &child,
    );
    // Instance 20: def1 = true → SHOW the child.
    write_upsert(
        &mut buf,
        &core_bytes(
            20,
            0,
            KIND_INSTANCE,
            200.0,
            200.0,
            100.0,
            100.0,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cp_values_bool(&[(1, true)]),
    );
    // Instance 21: def1 = false → HIDE the child.
    write_upsert(
        &mut buf,
        &core_bytes(
            21,
            0,
            KIND_INSTANCE,
            400.0,
            400.0,
            100.0,
            100.0,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cp_values_bool(&[(1, false)]),
    );
    buf
}

#[test]
fn per_instance_visible_override_hides_only_that_instances_child() {
    // THE CRUX: instance 20 (def1=true) SHOWS the variant's child; instance 21
    // (def1=false) HIDES it: same variant, different per-instance rendering.
    // Two instances < the promotion threshold → the INLINE path, so this proves the
    // OverrideContext lens with NO snapshot involved.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("per_instance_override: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_visible_override_two_instances());

    let clock = InstantClock::new();
    let mut total_rebakes = 0u32;
    for _ in 0..6 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
        total_rebakes += frame_metrics().instance_rebakes;
    }
    // Below the threshold → painted inline, never snapshot-baked.
    assert_eq!(
        total_rebakes, 0,
        "two instances (< threshold) paint inline: no snapshot bake, got {total_rebakes}"
    );

    let full = state.read_screen_rgba_for_test();
    // Instance 20 at (200,200): its child sits at world (230..270); (250,250) must be
    // MAGENTA (the child is SHOWN for def1=true).
    let shown = px(&full, 250, 250);
    assert!(
        shown.0 > 150 && shown.2 > 150 && shown.1 < 120,
        "instance 20 (visible=true) must SHOW the magenta child, got {shown:?}"
    );
    // Instance 21 at (400,400): its child would sit at world (430..470); (450,450)
    // must be GREEN (the child is HIDDEN for def1=false → the body shows through).
    let hidden = px(&full, 450, 450);
    assert!(
        hidden.1 > 150 && hidden.0 < 120 && hidden.2 < 120,
        "instance 21 (visible=false) must HIDE its child → green body, got {hidden:?} \
         (magenta = the per-instance override didn't apply)"
    );
    // Instance 20's non-child body corner stays green (sanity: the whole instance
    // isn't magenta; only the child region is).
    let body20 = px(&full, 210, 210);
    assert!(
        body20.1 > 150 && body20.0 < 120,
        "instance 20's body is green outside the child, got {body20:?}"
    );
}

/// Variant 10 + SIX instances: 20/21/22 with def1 = FALSE (hide), 23/24/25 with
/// def1 = TRUE (show). Each override GROUP has 3 instances = the promotion
/// threshold, so BOTH groups snapshot-bake: ONCE per group (3 identical props
/// share one bake), the two groups getting DISTINCT snapshots.
fn variant_two_override_groups_six_instances() -> Vec<u8> {
    let mut buf = bulk_header(8);
    write_upsert(
        &mut buf,
        &core_bytes(
            10,
            0,
            KIND_FRAME,
            0.0,
            0.0,
            100.0,
            100.0,
            SECTION_BIT_FILLS,
            0,
        ),
        &solid_fills(GREEN),
    );
    let mut child = solid_fills(MAGENTA);
    child.extend_from_slice(&cp_refs(1, 0, 0));
    write_upsert(
        &mut buf,
        &core_bytes(
            11,
            10,
            KIND_RECT,
            30.0,
            30.0,
            40.0,
            40.0,
            SECTION_BIT_FILLS | SECTION_BIT_COMPONENT_PROPS,
            0,
        ),
        &child,
    );
    // HIDE group (def1=false): 20 (100,100), 21 (100,300), 22 (100,500).
    for (i, y) in [100.0f32, 300.0, 500.0].iter().enumerate() {
        write_upsert(
            &mut buf,
            &core_bytes(
                20 + i as u32,
                0,
                KIND_INSTANCE,
                100.0,
                *y,
                100.0,
                100.0,
                SECTION_BIT_COMPONENT_PROPS,
                10,
            ),
            &cp_values_bool(&[(1, false)]),
        );
    }
    // SHOW group (def1=true): 23 (400,100), 24 (400,300), 25 (400,500).
    for (i, y) in [100.0f32, 300.0, 500.0].iter().enumerate() {
        write_upsert(
            &mut buf,
            &core_bytes(
                23 + i as u32,
                0,
                KIND_INSTANCE,
                400.0,
                *y,
                100.0,
                100.0,
                SECTION_BIT_COMPONENT_PROPS,
                10,
            ),
            &cp_values_bool(&[(1, true)]),
        );
    }
    buf
}

#[test]
fn identical_override_instances_share_one_bake_distinct_groups_split() {
    // GROUPING PROOF: two override groups of one variant (3 hide + 3 show). Each
    // group's 3 IDENTICAL-props instances share ONE bake (props_hash cache), and the
    // two groups get DISTINCT snapshots → `instance_rebakes == 2` on the cold frame
    // (NOT 1 shared-per-variant, NOT 6 per-instance). The pixels prove each group
    // renders its own resolved content.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("override_grouping: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_two_override_groups_six_instances());

    let clock = InstantClock::new();
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);
    let cold = frame_metrics();
    assert_eq!(
        cold.instance_rebakes, 2,
        "two override groups (3 hide + 3 show) bake ONCE each (identical props share, \
         different props split), got {} (1 = still shared-per-variant, 6 = no sharing)",
        cold.instance_rebakes
    );

    // Drive a few more frames so every promoted group's instances have repainted.
    for _ in 0..4 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
    }
    let full = state.read_screen_rgba_for_test();
    // HIDE-group instance 20 at (100,100): child region (130..170) → GREEN (hidden).
    let hidden = px(&full, 150, 150);
    assert!(
        hidden.1 > 150 && hidden.0 < 120 && hidden.2 < 120,
        "hide-group instance shows GREEN at its child region (child hidden), got {hidden:?}"
    );
    // SHOW-group instance 23 at (400,100): child region (430..470) → MAGENTA (shown).
    let shown = px(&full, 450, 150);
    assert!(
        shown.0 > 150 && shown.2 > 150 && shown.1 < 120,
        "show-group instance shows MAGENTA at its child region (child shown), got {shown:?}"
    );
}

// ── CP-E: PER-INSTANCE INSTANCE-SWAP (the swap proof) ─────────────────────────
//
// The crux of CP-E: a variant containing a NESTED instance that binds its
// `mainComponent` to an INSTANCE_SWAP def. Two outer instances give that def
// DIFFERENT swap targets → the nested instance renders a DIFFERENT component in
// each, even though both outer instances share ONE source variant. A third outer
// instance leaves the swap UNSET → the nested instance renders its OWN default
// target (the un-swapped path, unchanged). All three outer instances sit in their
// own swap group of 1 (< the promotion threshold), so they paint INLINE and the
// `OverrideContext::resolve_swap` lens is exercised directly (no snapshot).

/// Source variant 10 (GREEN) holds a nested instance 11 whose OWN default variant
/// is 50 (GRAY) and whose `mainComponent` binds to swap def 2. Off-screen target
/// variants 30 (CYAN) / 40 (YELLOW) / 50 (GRAY) are the swap targets: a nested
/// instance paints its target at the INSTANCE origin, cancelling the target's own
/// (x,y), so placing them off-screen keeps them out of the top-level paint while
/// still resolvable by the swap. Outer instances: 20 swaps to X (30), 21 swaps to
/// Y (40), 22 leaves the swap UNSET (renders default 50).
fn variant_swap_three_instances() -> Vec<u8> {
    let mut buf = bulk_header(8);
    let fmask = SECTION_BIT_FILLS;
    // Source variant 10: GREEN frame at (0,0) (its top-level paint is away from
    // every assert point).
    write_upsert(
        &mut buf,
        &core_bytes(10, 0, KIND_FRAME, 0.0, 0.0, 100.0, 100.0, fmask, 0),
        &solid_fills(GREEN),
    );
    // Nested instance 11 (child of 10): its own default variant is 50, its
    // mainComponent binds to swap def 2. No fills: it renders its (swapped) target.
    write_upsert(
        &mut buf,
        &core_bytes(
            11,
            10,
            KIND_INSTANCE,
            0.0,
            0.0,
            100.0,
            100.0,
            SECTION_BIT_COMPONENT_PROPS,
            50,
        ),
        &nested_instance_swap_ref(2),
    );
    // Off-screen swap targets (x = 2000 → never paints at top-level; the nested
    // instance cancels their (x,y) and paints them at its own origin).
    for (id, y, color) in [
        (30u32, 0.0f32, CYAN),
        (40, 200.0, YELLOW),
        (50, 400.0, GRAY),
    ] {
        write_upsert(
            &mut buf,
            &core_bytes(id, 0, KIND_FRAME, 2000.0, y, 100.0, 100.0, fmask, 0),
            &solid_fills(color),
        );
    }
    // Outer instance 20 at (200,200): swap def 2 → target 30 (CYAN).
    write_upsert(
        &mut buf,
        &core_bytes(
            20,
            0,
            KIND_INSTANCE,
            200.0,
            200.0,
            100.0,
            100.0,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cp_values_ref(&[(2, 30)]),
    );
    // Outer instance 21 at (400,400): swap def 2 → target 40 (YELLOW).
    write_upsert(
        &mut buf,
        &core_bytes(
            21,
            0,
            KIND_INSTANCE,
            400.0,
            400.0,
            100.0,
            100.0,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cp_values_ref(&[(2, 40)]),
    );
    // Outer instance 22 at (600,600): NO componentProps section → swap UNSET →
    // the nested instance renders its own default (50, GRAY).
    write_upsert(
        &mut buf,
        &core_bytes(22, 0, KIND_INSTANCE, 600.0, 600.0, 100.0, 100.0, 0, 10),
        &[],
    );
    buf
}

#[test]
fn per_instance_swap_repoints_the_nested_instance_per_outer_value() {
    // THE CRUX: instance 20 swaps its nested instance to component X (CYAN),
    // instance 21 to component Y (YELLOW), instance 22 leaves it unset (its own
    // default GRAY). Three swap groups of one → all INLINE (no snapshot), so this
    // proves the `resolve_swap` lens end-to-end.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("per_instance_swap: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_swap_three_instances());

    let clock = InstantClock::new();
    let mut total_rebakes = 0u32;
    for _ in 0..6 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
        total_rebakes += frame_metrics().instance_rebakes;
    }
    // Each swap group has one instance (< the promotion threshold) → painted inline.
    assert_eq!(
        total_rebakes, 0,
        "three distinct swap groups of one paint inline: no snapshot bake, got {total_rebakes}"
    );

    let full = state.read_screen_rgba_for_test();
    // Instance 20 at (200,200): its nested instance was SWAPPED to X → CYAN.
    let x = px(&full, 250, 250);
    assert!(
        x.2 > 150 && x.1 > 150 && x.0 < 120,
        "instance 20's nested instance renders target X (CYAN), got {x:?} \
         (green = the swap didn't apply)"
    );
    // Instance 21 at (400,400): its nested instance was SWAPPED to Y → YELLOW.
    let y = px(&full, 450, 450);
    assert!(
        y.0 > 150 && y.1 > 150 && y.2 < 120,
        "instance 21's nested instance renders target Y (YELLOW), got {y:?}"
    );
    // Instance 22 at (600,600): swap UNSET → the nested instance's own default GRAY.
    let g = px(&full, 650, 650);
    assert!(
        (100..=160).contains(&g.0) && (100..=160).contains(&g.1) && (100..=160).contains(&g.2),
        "instance 22 (un-swapped) renders the nested instance's default target (GRAY), got {g:?}"
    );
}

// ── CP-D: PER-INSTANCE TEXT (characters) OVERRIDE (the text proof) ─────────────
//
// The crux of CP-D: a variant containing a TEXT child that binds its `characters`
// to a TEXT def. Two outer instances give that def DIFFERENT override strings → the
// text child renders DIFFERENT content in each, even though both share ONE source
// variant. A third instance leaves the override UNSET → the text child renders its
// OWN base string. Three DISTINCT override values are three groups of ONE instance
// each, and promotion counts per group, so every one of them is below the
// threshold and paints INLINE, exercising the override lens end-to-end with no
// snapshot involved. Text is BLACK on the light background, so per-instance
// INK COVERAGE (dark pixels in the text box) tells the strings apart.

/// An INSTANCE componentProps section whose value is a characters (TEXT) override:
/// refs prefix all-unbound (an outer instance carries none), then count u16 + per
/// value `defId u32 + kind u8(=1 text) + len u32 + UTF-8 bytes`. CP-D.
fn cp_values_text(pairs: &[(u32, &str)]) -> Vec<u8> {
    let mut b = cp_refs(0, 0, 0);
    b.extend_from_slice(&(pairs.len() as u16).to_le_bytes());
    for (def, text) in pairs {
        b.extend_from_slice(&def.to_le_bytes());
        b.push(1); // PROP_VALUE_TEXT
        b.extend_from_slice(&(text.len() as u32).to_le_bytes());
        b.extend_from_slice(text.as_bytes());
    }
    b
}

/// One-paragraph one-span TEXT section carrying `text` (valid UTF-8) at `size`px,
/// BLACK (`0x000000FF`), fixed box, using the shared TEXT wire fixture.
fn cp_text_section(text: &str, size: f32) -> Vec<u8> {
    render_core::testing::delta::solid_text_section(text, 1, size, 0x000000ff, 1)
}

/// Variant 10 (200×48 transparent frame at world 0,0) holds a TEXT child 11 whose
/// `characters` binds to def 1, base string "Base". THREE instances (< the P7
/// threshold → INLINE): 20 at (200,200) overrides to "HHHHHHHH" (wide ink), 21 at
/// (400,400) overrides to "." (minimal ink), 22 at (600,600) leaves it UNSET (base
/// "Base"). The variant itself paints at world (0,0): a base-text reference.
fn variant_characters_override_three_instances() -> Vec<u8> {
    let mut buf = bulk_header(5);
    // Variant frame 10: no fill (transparent) so the black glyphs read on the bg.
    write_upsert(
        &mut buf,
        &core_bytes(10, 0, KIND_FRAME, 0.0, 0.0, 200.0, 48.0, 0, 0),
        &[],
    );
    // Text child 11: a TEXT section ("Base") THEN a componentProps refs block binding
    // `characters` (slot 1) to def 1; the fixed wire section order (text before props).
    let mut child = cp_text_section("Base", 32.0);
    child.extend_from_slice(&cp_refs(0, 1, 0));
    write_upsert(
        &mut buf,
        &core_bytes(
            11,
            10,
            KIND_TEXT,
            0.0,
            0.0,
            200.0,
            48.0,
            SECTION_BIT_TEXT | SECTION_BIT_COMPONENT_PROPS,
            0,
        ),
        &child,
    );
    // Instance 20: def1 = "HHHHHHHH" (wide ink).
    write_upsert(
        &mut buf,
        &core_bytes(
            20,
            0,
            KIND_INSTANCE,
            200.0,
            200.0,
            200.0,
            48.0,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cp_values_text(&[(1, "HHHHHHHH")]),
    );
    // Instance 21: def1 = "." (minimal ink).
    write_upsert(
        &mut buf,
        &core_bytes(
            21,
            0,
            KIND_INSTANCE,
            400.0,
            400.0,
            200.0,
            48.0,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cp_values_text(&[(1, ".")]),
    );
    // Instance 22: NO componentProps → the text child renders its OWN base "Base".
    write_upsert(
        &mut buf,
        &core_bytes(22, 0, KIND_INSTANCE, 600.0, 600.0, 200.0, 48.0, 0, 10),
        &[],
    );
    buf
}

/// Count BLACK-ink pixels (all RGB channels < 128) in a device-space box: the ink
/// coverage of whatever text painted there. Text is opaque black on the light bg, so
/// this cleanly separates strings by how much they draw.
fn ink_in_box(full: &[u8], x0: usize, y0: usize, w: usize, h: usize) -> usize {
    let mut n = 0;
    for y in y0..y0 + h {
        for x in x0..x0 + w {
            let (r, g, b, _) = px(full, x, y);
            if r < 128 && g < 128 && b < 128 {
                n += 1;
            }
        }
    }
    n
}

#[test]
fn per_instance_characters_override_renders_different_text_per_outer_value() {
    // THE CRUX: instance 20 shows "HHHHHHHH", instance 21 shows ".", instance 22
    // shows the base "Base"; same variant, three DIFFERENT rendered strings. All
    // three < the promotion threshold → INLINE, so this proves the `resolve_text`
    // lens + the per-(node, string) override layout end-to-end (no snapshot).
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("per_instance_characters: no system-default Metal device, skipping");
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
    state.apply_deltas(&variant_characters_override_three_instances());

    let clock = InstantClock::new();
    let mut total_rebakes = 0u32;
    for _ in 0..6 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
        total_rebakes += frame_metrics().instance_rebakes;
    }
    // Three distinct overrides split into three groups of one, each below the
    // promotion threshold, so nothing here is baked. (A promoted group WOULD draw
    // its override string, `a_promoted_component_shows_the_string_its_instances_override`
    // pins that, but then one bake would serve every instance in the group, which
    // is not what this case is about.)
    assert_eq!(
        total_rebakes, 0,
        "three one-instance groups paint inline: no snapshot bake, got {total_rebakes}"
    );

    let full = state.read_screen_rgba_for_test();
    // Ink coverage in each instance's text box (device == world at scale 1, dpr 1).
    let ink_base = ink_in_box(&full, 0, 0, 200, 48); // top-level variant base "Base"
    let ink_a = ink_in_box(&full, 200, 200, 200, 48); // instance 20 → "HHHHHHHH"
    let ink_b = ink_in_box(&full, 400, 400, 200, 48); // instance 21 → "."
    let ink_c = ink_in_box(&full, 600, 600, 200, 48); // instance 22 → base "Base"

    // All three instances render SOME text (none blank).
    assert!(ink_a > 0, "instance A rendered no text (ink {ink_a})");
    assert!(ink_b > 0, "instance B rendered no text (ink {ink_b})");
    assert!(ink_c > 0, "instance C rendered no text (ink {ink_c})");

    // A ("HHHHHHHH", 8 solid strokes) draws FAR more ink than B ("."), so instance A
    // and instance B render DIFFERENT strings (the per-instance override applied).
    assert!(
        ink_a > ink_b * 4,
        "A ('HHHHHHHH') must draw much more ink than B ('.'): a={ink_a} b={ink_b} \
         (equal ⇒ the per-instance text override didn't apply)"
    );
    // C (base "Base") is a middle string (more ink than the lone ".", less than the
    // wide "HHHHHHHH") so all THREE are distinguishable.
    assert!(
        ink_c > ink_b && ink_a > ink_c,
        "the three strings are distinct: A={ink_a} > C={ink_c} > B={ink_b}"
    );
    // C (no override) renders the SAME as the variant's own base text: its ink
    // coverage matches the top-level base render (both "Base"), proving a
    // no-override instance falls back to the node's own content.
    let base_diff = (ink_c as i64 - ink_base as i64).unsigned_abs();
    assert!(
        base_diff < 24,
        "instance C (no override) must render the variant's BASE text: C={ink_c} vs base={ink_base} \
         (diff {base_diff})"
    );
}

/// A component five levels deep: variant 10 draws an instance of 20, which draws
/// one of 30, and so on down to variant 50, whose own child rect is the only
/// coloured thing in the chain. Three instances of the OUTERMOST component, far
/// from every variant, so they are promoted and nothing incidental re-bakes them.
///
/// Ids are `10 * depth`, and each level's nested instance is `variant + 1`.
fn five_deep_component_chain() -> Vec<u8> {
    const DEPTH: u32 = 5;
    let fmask = SECTION_BIT_FILLS;
    // 5 variant frames + 4 nested instances + 1 innermost child + 3 top instances.
    let mut buf = bulk_header(DEPTH + (DEPTH - 1) + 1 + 3);
    for depth in 1..=DEPTH {
        let variant = depth * 10;
        write_upsert(
            &mut buf,
            &core_bytes(variant, 0, KIND_FRAME, 0.0, 0.0, 100.0, 100.0, fmask, 0),
            &solid_fills(GREEN),
        );
        if depth < DEPTH {
            // The level's whole content: an instance of the level below it.
            write_upsert(
                &mut buf,
                &core_bytes(
                    variant + 1,
                    variant,
                    KIND_INSTANCE,
                    0.0,
                    0.0,
                    100.0,
                    100.0,
                    0,
                    (depth + 1) * 10,
                ),
                &[],
            );
        } else {
            // The innermost component's own content: the pixel under test.
            write_upsert(
                &mut buf,
                &core_bytes(
                    variant + 1,
                    variant,
                    KIND_RECT,
                    50.0,
                    50.0,
                    40.0,
                    40.0,
                    fmask,
                    0,
                ),
                &solid_fills(MAGENTA),
            );
        }
    }
    for (i, (x, y)) in [(700.0, 700.0), (700.0, 500.0), (500.0, 700.0)]
        .into_iter()
        .enumerate()
    {
        write_upsert(
            &mut buf,
            &core_bytes(60 + i as u32, 0, KIND_INSTANCE, x, y, 100.0, 100.0, 0, 10),
            &[],
        );
    }
    buf
}

/// Recolour the INNERMOST component's child: five levels below the component the
/// on-screen instances are of.
fn recolor_innermost_child() -> Vec<u8> {
    let mut buf = header(1, 0); // one incremental record
    write_upsert(
        &mut buf,
        &core_bytes(
            51,
            50,
            KIND_RECT,
            50.0,
            50.0,
            40.0,
            40.0,
            SECTION_BIT_FILLS,
            0,
        ),
        &solid_fills(CYAN),
    );
    buf
}

#[test]
fn editing_a_component_five_levels_down_repaints_the_instances_on_screen() {
    // Staleness has to travel the nesting graph, not the parent chain: variant 50
    // is not an ancestor of variant 10, it is something variant 10 draws. An
    // invalidation that only walks ancestors leaves every instance on screen
    // showing the old picture until an unrelated edit happens to repaint it.
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("five-deep chain: no Metal device, skipping");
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
    state.apply_deltas(&five_deep_component_chain());
    let clock = InstantClock::new();
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);

    // Instance 60 sits at (700,700); the innermost child lands at local (50,50)
    // through all five levels, so device (750,750)–(790,790).
    let before = px(&state.read_screen_rgba_for_test(), 770, 770);
    assert!(
        before.0 > 150 && before.2 > 150 && before.1 < 120,
        "precondition: five levels of component still draw the innermost child, got {before:?}",
    );

    state.apply_deltas(&recolor_innermost_child());
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &clock);

    let after = px(&state.read_screen_rgba_for_test(), 770, 770);
    assert!(
        after.1 > 150 && after.2 > 150 && after.0 < 120,
        "editing the innermost component must reach the instances five levels above it: \
         its child region should be CYAN, got {after:?}",
    );
}

/// Even three copies of every one of these masters need no queue of
/// snapshot bakes. A zoom or an edit paints each directly into its tile.
#[test]
fn many_simple_masters_need_no_promotion_or_extra_frame() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        return;
    };
    let mut scene = bulk_header(16 * 4);
    for group in 0..16 {
        let id = 100 + group * 4;
        write_upsert(
            &mut scene,
            &core_bytes(
                id,
                0,
                KIND_RECT,
                5000.,
                5000.,
                24.,
                24.,
                SECTION_BIT_FILLS,
                0,
            ),
            &solid_fills(GREEN),
        );
        for n in 1..=3 {
            write_upsert(
                &mut scene,
                &core_bytes(
                    id + n,
                    0,
                    KIND_INSTANCE,
                    n as f32 * 36.,
                    group as f32 * 40.,
                    24.,
                    24.,
                    0,
                    id,
                ),
                &[],
            );
        }
    }
    let mut state = RenderState::with_budget(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Default::default()
        },
        VramBudget::desktop(),
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&scene), 0);
    for scale in [1., 0.5, 1.25] {
        state.set_viewport(0., 0., scale, SURFACE as f32, SURFACE as f32, 1.);
        let clock = InstantClock::new();
        let mut complete = false;
        for _ in 0..16 {
            let frame = state.render(1000., &clock);
            assert_eq!(frame_metrics().instance_rebakes, 0);
            if frame == render_core::render::FrameType::Full {
                complete = true;
                break;
            }
        }
        assert!(complete);
        let pixels = state.read_screen_rgba_for_test();
        for row in 0..16 {
            for n in 1..=3 {
                assert_eq!(
                    px(
                        &pixels,
                        ((n * 36 + 12) as f32 * scale) as usize,
                        ((row * 40 + 12) as f32 * scale) as usize
                    ),
                    (51, 204, 102, 255)
                );
            }
        }
    }
}

#[test]
fn a_new_gesture_and_an_edit_interrupt_promotion() {
    use render_core::render::Clock;
    struct At(f64);
    impl Clock for At {
        fn now_ms(&self) -> f64 {
            self.0
        }
    }
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        return;
    };
    let mut state = RenderState::with_budget(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Default::default()
        },
        VramBudget::desktop(),
    );
    render_core::testing::configure_test_background(&mut state);
    state.set_settle_quiet_ms(100.);
    assert_eq!(state.apply_deltas(&variant_with_two_instances()), 0);
    for _ in 0..8 {
        state.render(1000., &At(0.));
    }
    assert_eq!(state.vram_report().instance_est, 40000);
    for (time, scale) in [(1., 1.0001), (70., 1.25), (150., 0.5)] {
        state.set_viewport(0., 0., scale, SURFACE as f32, SURFACE as f32, 1.);
        state.render(1000., &At(time));
        assert_eq!(frame_metrics().instance_rebakes, 0);
        if time == 70. {
            assert_eq!(state.apply_deltas(&recolor_variant_child()), 0);
        }
    }
    for _ in 0..8 {
        state.render(1000., &At(251.));
    }
    let pixels = state.read_screen_rgba_for_test();
    for at in [135, 235, 335] {
        assert_eq!(px(&pixels, at, at), (51, 204, 102, 255));
    }
    assert_eq!(state.vram_report().instance_est, 10000);
    assert_eq!(state.settle_due_ms(), None);
}

/// A group can fit at 16× while 32 of them would take 50 MiB, before
/// the tile pool or Skia has kept any working space. Continue asking for
/// frames after Full to expose eviction loops hidden by an early exit.
#[test]
fn overlapping_large_snapshots_leave_room_for_tiles() {
    const CAP: usize = 64 * 1024 * 1024;
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        return;
    };
    let budget = VramBudget::with_cap_bytes(CAP);
    let mut scene = bulk_header(32 * 12);
    for group in 0..32 {
        let id = 100 + group * 12;
        write_upsert(
            &mut scene,
            &core_bytes(
                id,
                0,
                KIND_FRAME,
                10000.,
                10000.,
                40.,
                40.,
                SECTION_BIT_FILLS,
                0,
            ),
            &solid_fills(GREEN),
        );
        for n in 1..=8 {
            write_upsert(
                &mut scene,
                &core_bytes(
                    id + n,
                    id,
                    KIND_RECT,
                    n as f32,
                    1.,
                    1.,
                    1.,
                    SECTION_BIT_FILLS,
                    0,
                ),
                &solid_fills(MAGENTA),
            );
        }
        for n in 9..=11 {
            write_upsert(
                &mut scene,
                &core_bytes(
                    id + n,
                    0,
                    KIND_INSTANCE,
                    (n - 9) as f32 * 4.,
                    0.,
                    40.,
                    40.,
                    0,
                    id,
                ),
                &[],
            );
        }
    }
    let mut state = RenderState::with_budget(
        ctx,
        screen,
        Viewport {
            scale: 16.,
            dpr: 1.,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Default::default()
        },
        budget,
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&scene), 0);
    let clock = InstantClock::new();
    let mut bakes = 0;
    for _ in 0..10 {
        state.render(1000., &clock);
        bakes += frame_metrics().instance_rebakes;
        let v = state.vram_report();
        assert!(v.instance_est <= CAP - budget.tile_pool_bytes());
        assert!(v.resource_bytes <= CAP);
    }
    assert!(bakes > 0);
    assert_eq!(frame_metrics().instance_rebakes, 0);
    assert_eq!(
        px(&state.read_screen_rgba_for_test(), 320, 320),
        (51, 204, 102, 255)
    );
}
