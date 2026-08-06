use super::*;

use super::encoded::{
    encode_export, paint_raster_export_subtree, prepare_export_backdrops,
    prepare_export_backdrops_with_limit, with_export_backdrop_preflight, MAX_EXPORT_SUBTREE_NODES,
};
use crate::export::pdf::effect_island_geometry;
use crate::render::effects::painted_outset_per_side;
use crate::render::paint::paint_export_subtree;
use skia_safe::{surfaces, Surface};
use skia_safe::{Color, Image};

use crate::render::images::EmptyImageProvider;
use crate::render::instances::EmptyInstanceProvider;
use crate::render::text::EmptyTextLayoutProvider;
use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint as PaintData};
use crate::scene::shape::{Kind, Shape};
use crate::text::fonts::FontStore;

fn solid_rect(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        kind: Kind::Rect,
        x,
        y,
        w,
        h,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }],
        ..Shape::default()
    }
}

fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut px = [0u8; 4];
    let image = surface.image_snapshot();
    assert!(image.read_pixels(
        &info,
        &mut px,
        4,
        (x, y),
        skia_safe::image::CachingHint::Allow
    ));
    px
}

/// The ctx-agnostic export paint core + PNG/JPEG encode, exercised on a CPU
/// raster surface (no GPU context in `cargo test`). Pins: the encoded bytes are
/// a valid PNG whose dimensions are exactly `bounds × scale`, the interior is
/// the fill color, and a JPEG variant carries the JPEG magic. This is the DoD
/// golden/decode assertion for X2 (the GPU `RenderState::export_node` wraps this
/// same core + surface alloc + encode).
#[test]
fn export_paint_produces_png_and_jpeg_of_the_right_size() {
    let mut pool = ShapesPool::new();
    // Opaque red rect, no stroke/effect → painted_outset 0 → bounds == box.
    pool.upsert(solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));
    let modifiers = Modifiers::new();

    let (ox, oy, w, h) = export_bounds(&pool, &modifiers, 1, true).expect("bounds");
    assert_eq!((w, h), (40.0, 30.0));
    let scale = 2.0;
    let (dw, dh) = export_device_size(w, h, scale).expect("device size");
    assert_eq!((dw, dh), (80, 60));

    let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");
    let base = Matrix::scale((scale, scale))
        * Matrix::translate((-ox, -oy))
        * parent_world_matrix(&pool, &modifiers, 1);
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        1,
        &base,
        scale,
        Color::TRANSPARENT,
    );

    let image = surface.image_snapshot();
    assert_eq!((image.width(), image.height()), (80, 60));
    // Interior pixel is the red fill (center of the 80×60 surface).
    let px = read_px(&mut surface, 40, 30);
    assert_eq!(&px[0..3], &[255, 0, 0], "interior is the red fill");

    // PNG magic + right size via the encode helper (format 0).
    let png = encode_export(&image, None, EXPORT_FORMAT_PNG, 100).expect("png bytes");
    assert_eq!(&png[1..4], b"PNG");
    let decoded = Image::from_encoded(skia_safe::Data::new_copy(&png)).expect("decode png");
    assert_eq!((decoded.width(), decoded.height()), (80, 60));

    // JPEG magic (format 1). Alpha is flattened at bake time via the clear color.
    let jpg = encode_export(&image, None, EXPORT_FORMAT_JPEG, 90).expect("jpeg bytes");
    assert_eq!(&jpg[0..2], &[0xFF, 0xD8], "jpeg SOI magic");
}

#[test]
fn unknown_format_code_encodes_to_none() {
    assert!(export_encoded_format(EXPORT_FORMAT_PNG).is_some());
    assert!(export_encoded_format(EXPORT_FORMAT_JPEG).is_some());
    assert!(
        export_encoded_format(2).is_none(),
        "unknown format → None (never-silent)"
    );
    assert!(export_encoded_format(99).is_none());
}

#[test]
fn over_cap_and_degenerate_sizes_are_rejected() {
    // 100×50 at scale 100 → 10000×5000 device, over the 4096 cap → None.
    assert!(export_device_size(100.0, 50.0, 100.0).is_none());
    // Non-positive scale collapses to 0 device px → None.
    assert!(export_device_size(100.0, 50.0, 0.0).is_none());
    // A right-at-cap size is accepted; one past it is not.
    assert!(export_device_size(4096.0, 10.0, 1.0).is_some());
    assert!(export_device_size(4097.0, 10.0, 1.0).is_none());
}

#[test]
fn device_geometry_outward_aligns_fractional_and_negative_world_bounds() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 0.25, 1.25, 10.0, 4.0, 0xFF0000FF));
    pool.upsert(solid_rect(2, -0.25, -1.25, 10.0, 4.0, 0xFF0000FF));
    let modifiers = Modifiers::new();

    assert_eq!(
        compute_node_export_geometry(&pool, &modifiers, 1, 2.0, true),
        Some((0, 2, 21, 9))
    );
    assert_eq!(
        compute_node_export_geometry(&pool, &modifiers, 2, 2.0, true),
        Some((-1, -3, 21, 9))
    );
}

#[test]
fn device_geometry_uses_rotated_effect_bounds_and_descendant_union() {
    let mut pool = ShapesPool::new();
    let mut root = solid_rect(1, 0.25, 0.25, 10.0, 4.0, 0xFF0000FF);
    root.kind = Kind::Frame;
    root.rotation = 90.0;
    pool.upsert(root);
    let mut child = solid_rect(2, 20.25, 5.25, 2.0, 2.0, 0x00FF00FF);
    child.parent = 1;
    child.effects = vec![Effect {
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x000000FF,
        offset: (0.0, 0.0),
        radius: 2.0,
        spread: 1.0,
    }];
    pool.upsert(child);
    let modifiers = Modifiers::new();

    let own = compute_node_export_geometry(&pool, &modifiers, 1, 2.0, true)
        .expect("rotated own geometry");
    let union = compute_node_export_geometry(&pool, &modifiers, 1, 2.0, false)
        .expect("descendant visual union");

    assert!(own.2 > 0 && own.3 > 0);
    assert!(union.2 >= own.2 && union.3 >= own.3);
    assert_ne!(union, own, "effect-inflated descendant expands geometry");
}

#[test]
fn device_geometry_rejects_unknown_degenerate_non_finite_overflow_and_cap() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 0.0, 0.0, 10.0, 10.0, 0xFF0000FF));
    pool.upsert(solid_rect(2, 0.0, 0.0, 0.0, 10.0, 0xFF0000FF));
    pool.upsert(solid_rect(3, f32::MAX, 0.0, f32::MAX, 10.0, 0xFF0000FF));
    let modifiers = Modifiers::new();

    assert!(compute_node_export_geometry(&pool, &modifiers, 999, 1.0, true).is_none());
    assert!(compute_node_export_geometry(&pool, &modifiers, 2, 1.0, true).is_none());
    assert!(compute_node_export_geometry(&pool, &modifiers, 1, f32::NAN, true).is_none());
    assert!(compute_node_export_geometry(&pool, &modifiers, 1, f32::INFINITY, true).is_none());
    assert!(compute_node_export_geometry(&pool, &modifiers, 3, 2.0, true).is_none());
    assert!(compute_node_export_geometry(&pool, &modifiers, 1, 410.0, true).is_none());
}

#[test]
fn device_geometry_world_origin_preserves_transparent_fractional_padding() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 0.25, 0.25, 2.0, 2.0, 0xFF0000FF));
    let modifiers = Modifiers::new();
    let scale = 2.0;
    let (left, top, width, height) =
        compute_node_export_geometry(&pool, &modifiers, 1, scale, true).expect("geometry");
    let mut surface = surfaces::raster_n32_premul((width, height)).expect("surface");
    let base = Matrix::scale((scale, scale))
        * Matrix::translate((-(left as f32 / scale), -(top as f32 / scale)))
        * parent_world_matrix(&pool, &modifiers, 1);
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        1,
        &base,
        scale,
        Color::TRANSPARENT,
    );

    assert_eq!((left, top, width, height), (0, 0, 5, 5));
    let edge_alpha = read_px(&mut surface, 0, 0)[3];
    assert!(
        edge_alpha > 0 && edge_alpha < 255,
        "fractional origin preserves partially covered edge alpha, got {edge_alpha}"
    );
    assert_eq!(&read_px(&mut surface, 2, 2)[0..3], &[255, 0, 0]);
}

/// Task 5.5 — the effect-island BAKE core (CPU, no GPU/metal). A drop-shadow
/// rect's isolated subtree, baked through the SAME `paint_export_subtree` +
/// `effect_island_geometry` recipe `bake_effect_islands` uses, must carry BOTH
/// the fill AND the baked shadow — proving effects bake IN (reused, not
/// reimplemented), over the MINIMAL box+outset region.
#[test]
fn effect_island_bakes_the_drop_shadow_into_an_isolated_raster() {
    let mut pool = ShapesPool::new();
    let mut rect = solid_rect(1, 100.0, 100.0, 40.0, 40.0, 0xFF0000FF);
    rect.effects = vec![Effect {
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x000000FF,
        offset: (0.0, 0.0),
        radius: 20.0,
        spread: 6.0,
    }];
    pool.upsert(rect);
    let modifiers = Modifiers::new();

    let shape = pool.get(1).unwrap();
    let eff = modifiers.effective_local(shape);
    let reach = painted_outset_per_side(shape);
    let local = local_matrix(&eff, shape.flip_horizontal);
    let scale = 2.0;
    let geo = effect_island_geometry(eff.w, eff.h, reach, &local, scale).expect("island geometry");
    // MINIMAL region: box (40) + per-side reach, not the whole scene.
    assert!((geo.local_rect.2 - (40.0 + reach[0] + reach[2])).abs() < 1e-3);

    let mut surface = surfaces::raster_n32_premul((geo.dev_w, geo.dev_h)).expect("raster surface");
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        1,
        &geo.base,
        scale,
        Color::TRANSPARENT,
    );

    // Center of the island = the rect fill.
    let center = read_px(&mut surface, geo.dev_w / 2, geo.dev_h / 2);
    assert_eq!(
        &center[0..3],
        &[255, 0, 0],
        "island center is the rect fill"
    );
    assert_eq!(center[3], 255, "fill is opaque");

    // A pixel just OUTSIDE the rect box (the top-left reach margin), still INSIDE
    // the island, carries the baked drop shadow — the effect is IN the island, not
    // dropped. The box's device left/top edge is `reach × scale`; sample a few px
    // inside that margin where the (spread-dilated) shadow is strong.
    let margin = ((reach[0].min(reach[1]) * scale) as i32 - 4).max(1);
    let shadow = read_px(&mut surface, margin, margin);
    assert!(
        shadow[3] > 0,
        "the reach margin carries the baked drop shadow (alpha > 0), got {shadow:?}"
    );
}

#[test]
fn bounds_none_for_unknown_id_and_degenerate_box() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 0.0, 0.0, 0.0, 0.0, 0xFF0000FF)); // zero-size
    let modifiers = Modifiers::new();
    assert!(
        export_bounds(&pool, &modifiers, 1, true).is_none(),
        "degenerate box → None"
    );
    assert!(
        export_bounds(&pool, &modifiers, 999, true).is_none(),
        "unknown id → None"
    );
}

#[test]
fn contents_only_false_expands_to_the_subtree_visual_union() {
    let mut pool = ShapesPool::new();
    let mut root = solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF);
    root.kind = Kind::Frame;
    pool.upsert(root);
    let mut child = solid_rect(2, 35.0, 5.0, 30.0, 10.0, 0x00FF00FF);
    child.parent = 1;
    pool.upsert(child);
    let modifiers = Modifiers::new();

    assert_eq!(
        export_bounds(&pool, &modifiers, 1, true),
        Some((10.0, 20.0, 40.0, 30.0))
    );
    assert_eq!(
        export_bounds(&pool, &modifiers, 1, false),
        Some((10.0, 20.0, 65.0, 30.0))
    );
}

/// GAP 2 — variant snapshot base matrix (export). An instance renders its
/// variant; export paints it INLINE (no viewport snapshots — empty instance
/// provider), so the inline fallback's base matrix MUST cancel the variant's
/// stored `(x, y)` and land it at the instance's SCALED origin. A wrong base
/// matrix paints the far-away variant off the export surface → a blank center.
/// Headless (raster surface, solid-fill variant frame — no GPU/text needed).
/// Fixed by `82c3df10` (export → inline variant painting); this locks the
/// variant-position invariant against regression at a non-1 scale + offset.
#[test]
fn export_paints_instance_variant_at_scaled_origin_via_inline_base_matrix() {
    let mut pool = ShapesPool::new();
    // Variant frame FAR from the origin, opaque green fill.
    let mut variant = solid_rect(10, 1000.0, 1000.0, 300.0, 40.0, 0x00FF00FF);
    variant.kind = Kind::Frame;
    pool.upsert(variant);
    // Instance at a non-origin position pointing at the variant.
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 400.0,
        y: 250.0,
        w: 300.0,
        h: 40.0,
        instance_variant: Some(10),
        ..Shape::default()
    });
    let modifiers = Modifiers::new();

    // Export bounds = the instance's OWN world box (contents-only), never the
    // variant's far-away box.
    let (ox, oy, w, h) = export_bounds(&pool, &modifiers, 20, true).expect("bounds");
    assert_eq!((ox, oy, w, h), (400.0, 250.0, 300.0, 40.0));
    let scale = 2.0;
    let (dw, dh) = export_device_size(w, h, scale).expect("device size");
    assert_eq!((dw, dh), (600, 80));

    let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");
    let base = Matrix::scale((scale, scale))
        * Matrix::translate((-ox, -oy))
        * parent_world_matrix(&pool, &modifiers, 20);
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        // Empty instance provider ⇒ the walk takes the INLINE fallback (no
        // snapshot), exercising the inline base matrix — the export path.
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        20,
        &base,
        scale,
        Color::TRANSPARENT,
    );

    // The variant's green fill lands at the scaled instance origin (center of
    // the 600×80 surface). A wrong base matrix → the far variant paints
    // off-surface → a transparent center (the regression this guards).
    let px = read_px(&mut surface, 300, 40);
    assert_eq!(
        &px[0..3],
        &[0, 255, 0],
        "inline variant fill lands at the instance's scaled export origin"
    );
}

/// GAP 4 — `contents_only = false` must union the WHOLE subtree's VISUAL
/// bounds, so a child whose DROP SHADOW (an EFFECT, not geometry) reaches past
/// the parent frame's own box isn't clipped away. The existing
/// `contents_only_false_expands_to_the_subtree_visual_union` covers a
/// geometrically-overflowing child; this pins the EFFECT-reach case. Fixed in
/// `82c3df10` (per-node `world_aabb.outset(painted_outset)` union); the union
/// is computed here from the same primitives (no hardcoded blur-reach magic).
#[test]
fn contents_only_false_unions_a_child_drop_shadow_reaching_past_the_frame() {
    let mut pool = ShapesPool::new();
    // Root frame, no effects → its own painted reach is 0.
    let mut frame = solid_rect(1, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF);
    frame.kind = Kind::Frame;
    pool.upsert(frame);
    // Child fully INSIDE the frame box, but with a big drop shadow whose
    // spread alone (60) guarantees its reach spills past the frame on every
    // side — independent of the exact blur-write-reach formula.
    pool.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Rect,
        x: 30.0,
        y: 40.0,
        w: 20.0,
        h: 20.0,
        effects: vec![Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 40.0,
            spread: 60.0,
        }],
        ..Shape::default()
    });
    let modifiers = Modifiers::new();

    // contents-only clips to the frame's OWN box — the child's shadow is out.
    assert_eq!(
        export_bounds(&pool, &modifiers, 1, true),
        Some((0.0, 0.0, 100.0, 100.0))
    );

    // The child's VISUAL bounds = its world AABB inflated by its painted reach
    // (drop-shadow spread + blur), computed with the SAME helper export uses.
    let frame_box = pool.world_aabb(1, &modifiers).expect("frame aabb");
    let child_reach = painted_outset(pool.get(2).expect("child"));
    let child_visual = pool
        .world_aabb(2, &modifiers)
        .expect("child aabb")
        .outset(child_reach);

    let exp_l = frame_box.x.min(child_visual.x);
    let exp_t = frame_box.y.min(child_visual.y);
    let exp_r = (frame_box.x + frame_box.w).max(child_visual.x + child_visual.w);
    let exp_b = (frame_box.y + frame_box.h).max(child_visual.y + child_visual.h);

    // The union equals frame ∪ child-visual — the shadow reach is included.
    assert_eq!(
        export_bounds(&pool, &modifiers, 1, false),
        Some((exp_l, exp_t, exp_r - exp_l, exp_b - exp_t))
    );

    // …and it strictly expands past the frame on every side because of the
    // EFFECT reach (not geometry) — the clip this gap forbids would drop it.
    assert!(
        exp_l < frame_box.x,
        "shadow expands the union left past the frame"
    );
    assert!(
        exp_t < frame_box.y,
        "shadow expands the union top past the frame"
    );
    assert!(
        exp_r > frame_box.x + frame_box.w,
        "shadow expands the union right past the frame"
    );
    assert!(
        exp_b > frame_box.y + frame_box.h,
        "shadow expands the union bottom past the frame"
    );
}

/// GAP 3 — native WIDTH/HEIGHT constraints. The wasm host
/// (`wasm_api::export_node`) and the native host (`native_api` `Msg::ExportNode`)
/// BOTH route through `RenderState::export_node` → this ONE `export_device_size`,
/// so the device dimensions, the `MAX_EXPORT_PX` cap, the `ceil` rounding, and
/// the `scale`/DPR multiplier can never diverge between hosts. Already
/// single-sourced (native `contents_only` threaded in `82c3df10`); this pins
/// the size contract, keying the cap on the CONSTANT NAME so a retune of the
/// texture limit doesn't force a test edit.
#[test]
fn export_device_size_is_the_single_capped_source_for_both_hosts() {
    let cap = MAX_EXPORT_PX as f32;
    // Right at the cap is accepted; one past it is rejected (never truncated).
    assert_eq!(
        export_device_size(cap, 10.0, 1.0),
        Some((MAX_EXPORT_PX, 10))
    );
    assert!(
        export_device_size(cap + 1.0, 10.0, 1.0).is_none(),
        "one past MAX_EXPORT_PX → rejected (empty export, never downscaled)"
    );
    // A fractional device size rounds UP (ceil) — never a partial-pixel cut.
    assert_eq!(export_device_size(10.4, 10.6, 1.0), Some((11, 11)));
    // scale is the DPR/scale multiplier applied identically on both hosts.
    assert_eq!(export_device_size(100.0, 50.0, 2.0), Some((200, 100)));
    // A non-positive scale collapses to 0 device px → rejected on both hosts.
    assert!(export_device_size(100.0, 50.0, 0.0).is_none());
}

fn background_blur(radius: f32) -> Effect {
    Effect {
        kind: EffectKind::BackgroundBlur,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0,
        offset: (0.0, 0.0),
        radius,
        spread: 0.0,
    }
}

fn translucent_backdrop(
    id: u32,
    parent: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rgba: u32,
    radius: f32,
) -> Shape {
    let mut shape = solid_rect(id, x, y, w, h, rgba);
    shape.parent = parent;
    shape.effects = vec![background_blur(radius)];
    shape
}

#[test]
fn raster_export_backdrop_uses_non_commuting_world_to_device_transform_and_filters_subtree() {
    let mut pool = ShapesPool::new();
    let modifiers = Modifiers::new();

    pool.upsert(Shape {
        id: 900,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 173.0,
        y: 91.0,
        w: 300.0,
        h: 260.0,
        rotation: -13.0,
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 100,
        parent: 900,
        kind: Kind::Frame,
        x: 37.0,
        y: 29.0,
        w: 160.0,
        h: 120.0,
        rotation: 21.0,
        ..Shape::default()
    });

    let mut left = solid_rect(101, 0.0, 0.0, 90.0, 120.0, 0x0000FFFF);
    left.parent = 100;
    pool.upsert(left);
    let mut right = solid_rect(102, 90.0, 0.0, 70.0, 120.0, 0xFF0000FF);
    right.parent = 100;
    pool.upsert(right);
    pool.upsert(translucent_backdrop(
        103, 100, 45.0, 25.0, 70.0, 70.0, 0xFFFFFF66, 40.0,
    ));

    // Same effect kind, but not reachable from export root 100. A pool-wide
    // backdrop scan would draw two nodes and violate isolated export semantics.
    pool.upsert(translucent_backdrop(
        50,
        ROOT_PARENT,
        0.0,
        0.0,
        160.0,
        120.0,
        0x00FF00CC,
        40.0,
    ));

    let scale = 2.25;
    let (device_left, device_top, dw, dh) =
        compute_node_export_geometry(&pool, &modifiers, 100, scale, true).expect("geometry");
    let origin_x = device_left as f32 / scale;
    let origin_y = device_top as f32 / scale;
    let plan = prepare_export_backdrops(&pool, 100).expect("valid export preflight");
    let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");

    let drawn = paint_raster_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        100,
        origin_x,
        origin_y,
        scale,
        Color::TRANSPARENT,
        &plan,
    );
    assert_eq!(drawn, 1, "only the selected subtree's backdrop may draw");

    let panel = pool
        .world_aabb(103, &modifiers)
        .expect("panel world bounds");
    let panel_x = ((panel.x + panel.w * 0.5 - origin_x) * scale).round() as i32;
    let panel_y = ((panel.y + panel.h * 0.5 - origin_y) * scale).round() as i32;
    assert!((0..dw).contains(&panel_x) && (0..dh).contains(&panel_y));
    let frosted = read_px(&mut surface, panel_x, panel_y);
    assert!(
        frosted[0] > 110 && frosted[1] > 90 && frosted[2] > 180,
        "panel center must land at its transformed device point and contain white tint + red/blue blur; got {frosted:?}"
    );

    let sharp = pool
        .world_aabb(101, &modifiers)
        .expect("left detail bounds");
    let sharp_x = ((sharp.x + sharp.w * 0.20 - origin_x) * scale).round() as i32;
    let sharp_y = ((sharp.y + sharp.h * 0.50 - origin_y) * scale).round() as i32;
    let outside = read_px(&mut surface, sharp_x, sharp_y);
    assert_eq!(
        &outside[0..3],
        &[0, 0, 255],
        "pixels outside the transformed panel remain sharp"
    );
}

#[test]
fn raster_export_backdrops_use_live_sorted_id_order_not_child_insertion_order() {
    let mut pool = ShapesPool::new();
    let modifiers = Modifiers::new();
    let mut root = solid_rect(1, 0.0, 0.0, 100.0, 100.0, 0xFFFFFFFF);
    root.kind = Kind::Frame;
    pool.upsert(root);

    // Insert high id first and low id second. Child/DFS order is 30 → 10, while
    // live `blit_backdrop` order is sorted 10 → 30.
    pool.upsert(translucent_backdrop(
        30, 1, 20.0, 20.0, 60.0, 60.0, 0xFF000080, 4.0,
    ));
    pool.upsert(translucent_backdrop(
        10, 1, 20.0, 20.0, 60.0, 60.0, 0x0000FF80, 4.0,
    ));

    let plan = prepare_export_backdrops(&pool, 1).expect("valid export preflight");
    let mut surface = surfaces::raster_n32_premul((100, 100)).expect("raster surface");
    let drawn = paint_raster_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        1,
        0.0,
        0.0,
        1.0,
        Color::TRANSPARENT,
        &plan,
    );
    assert_eq!(drawn, 2);
    let overlap = read_px(&mut surface, 50, 50);
    assert!(
        overlap[0] > overlap[2] && overlap[2] > overlap[1],
        "sorted 10-blue then 30-red must leave R > B > G; insertion order would leave B > R; got {overlap:?}"
    );
}

#[test]
fn raster_export_backdrop_preflight_is_fail_closed_for_unknown_cycle_and_limit() {
    assert_eq!(MAX_EXPORT_SUBTREE_NODES, 100_000);
    let empty = ShapesPool::new();
    assert!(prepare_export_backdrops(&empty, 404).is_none());

    let mut cyclic = ShapesPool::new();
    cyclic.upsert(Shape {
        id: 1,
        parent: 2,
        kind: Kind::Frame,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    cyclic.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Frame,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    assert!(prepare_export_backdrops(&cyclic, 1).is_none());

    let mut cyclic_ancestors = ShapesPool::new();
    cyclic_ancestors.upsert(Shape {
        id: 1,
        parent: 2,
        kind: Kind::Frame,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    cyclic_ancestors.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Frame,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    cyclic_ancestors.upsert(Shape {
        id: 3,
        parent: 1,
        kind: Kind::Rect,
        w: 10.0,
        h: 10.0,
        ..Shape::default()
    });
    assert!(
        prepare_export_backdrops(&cyclic_ancestors, 3).is_none(),
        "a valid leaf below a cyclic ancestor chain must fail preflight"
    );

    let mut over_limit = ShapesPool::new();
    over_limit.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    over_limit.upsert(Shape {
        id: 11,
        parent: 10,
        kind: Kind::Rect,
        w: 10.0,
        h: 10.0,
        ..Shape::default()
    });
    over_limit.upsert(Shape {
        id: 12,
        parent: 10,
        kind: Kind::Rect,
        w: 10.0,
        h: 10.0,
        ..Shape::default()
    });
    assert!(prepare_export_backdrops_with_limit(&over_limit, 10, 2).is_none());

    for (label, pool, id, max_nodes) in [
        ("unknown", &empty, 404, MAX_EXPORT_SUBTREE_NODES),
        ("selected cycle", &cyclic, 1, MAX_EXPORT_SUBTREE_NODES),
        (
            "cyclic ancestors",
            &cyclic_ancestors,
            3,
            MAX_EXPORT_SUBTREE_NODES,
        ),
        ("node limit", &over_limit, 10, 2),
    ] {
        for format in [EXPORT_FORMAT_PNG, EXPORT_FORMAT_JPEG] {
            let mut sentinel = surfaces::raster_n32_premul((8, 8)).expect("sentinel surface");
            sentinel.canvas().clear(Color::from_argb(255, 7, 19, 31));
            let before = read_px(&mut sentinel, 4, 4);

            let encoded = with_export_backdrop_preflight(pool, id, max_nodes, |_backdrops| {
                // This callback stands in for every post-preflight production
                // side effect: allocation/clear/paint, snapshot, then encode.
                // `RenderState::export_node` is required to use this same gate.
                sentinel.canvas().clear(Color::RED);
                let image = sentinel.image_snapshot();
                encode_export(&image, None, format, 90)
            });

            assert!(encoded.is_none(), "{label} must not produce encoded bytes");
            assert_eq!(
                read_px(&mut sentinel, 4, 4),
                before,
                "{label} must not run any post-preflight side effect"
            );
        }
    }
}
