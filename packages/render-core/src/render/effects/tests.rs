//! Unit + golden tests for the `effects` pass. White-box: poke the concern fns
//! directly + read pixels. (The one test that needs a file-private helper —
//! `max_visible_background_blur_radius` — lives inline in `backdrop.rs`.)

use super::*;
use crate::render::arrows::ARROWHEAD_LENGTH;
use crate::render::geometry::silhouette;
use crate::render::paint::paint_tile;
use crate::render::paints::unpack_color4f;
use crate::render::Viewport;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{
    EndpointKind, BlendMode, Effect, EffectKind, Fill, FillRule, Paint as PaintData, PathData,
    PathVertex, PointsData, Stroke, StrokePosition, SubPath, VertexType,
};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;
use crate::testing::{assert_image_close, golden_update_requested};
use skia_safe::{surfaces, Color, EncodedImageFormat, Paint, Rect, Surface};
use std::path::PathBuf;

    const BLACK: u32 = 0x000000FF;
    const RED: u32 = 0xFF0000FF;

    fn solid_fill(rgba: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }
    }

    fn solid_stroke(rgba: u32, width: f32, position: StrokePosition) -> Stroke {
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position,
            cap: crate::scene::paint_data::StrokeCap::Butt,
            opacity: 1.0,
            width,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: PaintData::Solid { rgba },
            border_contour: None,
        }
    }

    fn drop_shadow(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Effect {
        Effect { program: None,
            kind: EffectKind::DropShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba,
            offset,
            radius,
            spread,
        }
    }

    fn layer_blur(radius: f32) -> Effect {
        Effect { program: None,
            kind: EffectKind::Blur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    fn inner_shadow(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Effect {
        Effect { program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba,
            offset,
            radius,
            spread,
        }
    }

    /// Rasterize ONLY the shape's inner shadows over a fully-opaque body of
    /// `body_rgba` onto a transparent 384² surface, translated to the shape's
    /// world position (local-space contract). The body is drawn first (so the
    /// "inner shadow over the fill" relation is observable), then the inner
    /// shadows — mirroring the paint walk's body → children → inner-shadow
    /// order for a leaf shape.
    fn inner_shadow_over_body_surface(shape: &Shape, body_rgba: u32, world_opacity: f32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        if body_rgba != 0 {
            if let Some(path) = silhouette(shape, &eff) {
                let mut paint = Paint::new(unpack_color4f(body_rgba), None);
                paint.set_anti_alias(true);
                paint.set_alpha_f(paint.alpha_f() * world_opacity);
                surface.canvas().draw_path(&path, &paint);
            }
        }
        draw_inner_shadows(surface.canvas(), shape, &eff, world_opacity);
        surface.canvas().restore();
        surface
    }

    fn filled_rect(x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id: 1,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: if fill == 0 { vec![] } else { vec![solid_fill(fill)] },
            ..Shape::default()
        }
    }

    /// Rasterize ONLY the shape's drop shadows onto a transparent 384² surface,
    /// translated to the shape's world position (local-space contract:
    /// placement on the canvas matrix, geometry at (0, 0, w, h)).
    fn shadow_surface(shape: &Shape, world_opacity: f32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        draw_drop_shadows(surface.canvas(), shape, &eff, world_opacity);
        surface.canvas().restore();
        surface
    }

    /// Paint one tile of `pool` into a fresh 512² surface.
    fn tile_surface(pool: &ShapesPool, tile: (i32, i32), vp: &Viewport) -> Surface {
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            tile,
            0,
            pool,
            &Modifiers::new(),
            vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            // Seed from the test scale (no hysteresis) — matches the old raw
            // per-tile `scale >= LOD_SHADOWS` check the shadow-LOD tests rely on.
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off — full fidelity
            None,
        );
        surface
    }

    fn test_viewport() -> Viewport {
        Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        }
    }

    /// Read one RGBA pixel (unpremultiplied) from the surface.
    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    /// Per-channel closeness (±tol) — blur kernels are device-approximated.
    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= tol,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    // ── (Q6/Q7) per-effect blend mode reaches the shadow paint ────────────

    #[test]
    fn drop_shadow_linear_dodge_blend_adds_onto_backdrop() {
        // A hard (radius 0) opaque-RED drop shadow with linear-dodge blend,
        // drawn OVER an opaque-GREEN backdrop: native Skia `Plus` adds the
        // channels → yellow, so the GREEN channel survives (255). A Normal-blend
        // shadow would OVERWRITE to red (G = 0) — the green channel is the
        // discriminator proving the effect's blend mode actually reaches the
        // shadow paint (Q6 end-to-end + Q7's linear-dodge → Plus mapping).
        let mut s = filled_rect(40.0, 40.0, 120.0, 120.0, RED);
        s.effects = vec![Effect {
            blend_mode: BlendMode::LinearDodge,
            ..drop_shadow(0xFF0000FF, (0.0, 0.0), 0.0, 0.0)
        }];

        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::from_argb(255, 0, 255, 0)); // opaque green backdrop
        let eff = EffectiveLocal::from_shape(&s);
        surface.canvas().save();
        surface.canvas().translate((s.x, s.y));
        draw_drop_shadows(surface.canvas(), &s, &eff, 1.0);
        surface.canvas().restore();

        // Interior (world 100,100 → inside 40..160): red + green = yellow.
        assert_px_close(
            read_px(&mut surface, 100, 100),
            [255, 255, 0, 255],
            2,
            "linear-dodge adds red onto green",
        );
    }

    // ── (a) σ = radius / 2 ────────────────────────────────────────────────

    #[test]
    fn drop_shadow_sigma_is_radius_half() {
        // Rect (100,100) 100×100, black shadow radius 8 → σ = 4, no offset,
        // no spread. The blurred step edge follows the Gaussian CDF:
        // alpha(d outside) = Φ(−d/σ). Probes on the left-edge mid-height
        // profile (the y-factor is ≈ 1 there).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 8.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // (99,150): d = 0.5 → Φ(−0.125) = 0.450 → α ≈ 115.
        assert_px_close(read_px(&mut surface, 99, 150), [0, 0, 0, 115], 8, "near edge",
    );
        // (95,150): d = 4.5 → Φ(−1.125) = 0.130 → α ≈ 33. SIGMA
        // DISCRIMINATOR: the σ = 0.577·8 + 0.5 = 5.116 approximation predicts
        // Φ(−0.880) = 0.190 → α ≈ 48 — outside this pin's ±7 band.
        assert_px_close(read_px(&mut surface, 95, 150), [0, 0, 0, 33], 7, "σ = r/2 falloff",
    );
        // (87,150): d = 12.5 ≈ 3.1σ → essentially zero.
        assert_px_close(read_px(&mut surface, 87, 150), [0, 0, 0, 0], 2, "3σ out");
        // Deep inside the silhouette (≫ 3σ from every edge): full shadow.
        assert_px_close(read_px(&mut surface, 150, 150), [0, 0, 0, 255], 2, "core");
    }

    // ── (b) spread (D3): geometric for rect/rrect/ellipse, dilate for path ─

    #[test]
    fn spread_grows_rrect_corners_geometrically_not_boxy() {
        // Rrect (200,200) 100×100 r=10, spread 6, radius 0 (no blur → crisp
        // geometry). D3: shadow silhouette = rect outset by 6 with corner
        // radii 10 + 6 = 16 — TL arc center stays at local (10,10).
        let mut s = filled_rect(200.0, 200.0, 100.0, 100.0, RED);
        s.corner_radius = [10.0; 4];
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // CORNER DISCRIMINATOR (197,197): center local (−2.5,−2.5), distance
        // from the arc center (10,10) = 12.5·√2 ≈ 17.68 > 16 → OUTSIDE the
        // geometric r=16 corner. A morphological dilate (Chebyshev ball)
        // reaches (−3.07,−3.07) on this diagonal → would cover it (boxy
        // corner). Must be exactly empty.
        assert_eq!(read_px(&mut surface, 197, 197), [0, 0, 0, 0], "geometric corner");
        // Mid-edge outset: local x = −2.5 ∈ (−6, 0) → covered.
        assert_px_close(read_px(&mut surface, 197, 250), [0, 0, 0, 255], 2, "edge outset",
    );
        // Past the 6-unit outset: local x = −6.5 → empty.
        assert_eq!(read_px(&mut surface, 193, 250), [0, 0, 0, 0], "past outset");
        // Body region is full shadow (no blur).
        assert_px_close(read_px(&mut surface, 250, 250), [0, 0, 0, 255], 2, "core");
    }

    #[test]
    fn spread_on_ellipse_outsets_the_radius() {
        // 100×100 ellipse (circle r=50, center (150,150)), spread 6 → shadow
        // circle r = 56 (the conscious radius-outset approximation).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.kind = Kind::Ellipse;
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Diagonal pixel (190,190): dist = 40.5·√2 ≈ 57.28 > 56 → empty.
        // A dilate would reach 50 + 6·√2 ≈ 58.49 here → covered. A
        // bbox-shaped shadow (TS's polyline/none arm) would cover it too.
        assert_eq!(read_px(&mut surface, 190, 190), [0, 0, 0, 0], "circular outset");
        // Diagonal (188,188): dist ≈ 54.45 ∈ (50, 56) → covered.
        assert_px_close(read_px(&mut surface, 188, 188), [0, 0, 0, 255], 2, "outset ring",
    );
        // Axis probe (95,150): dist ≈ 54.5 < 56 → covered.
        assert_px_close(read_px(&mut surface, 95, 150), [0, 0, 0, 255], 2, "axis outset",
    );
        // Axis probe (93,150): dist ≈ 56.5 > 56 → empty.
        assert_eq!(read_px(&mut surface, 93, 150), [0, 0, 0, 0], "past axis outset");
    }

    #[test]
    fn spread_on_path_kind_falls_back_to_dilate() {
        // `path` kind: no closed-form outset — spread routes through
        // image_filters::dilate (the ONLY dilate route). Closed 60×60 square
        // sub-path at (100,100), spread 6, radius 0.
        let square = SubPath {
            closed: true,
            vertices: [(0.0, 0.0), (60.0, 0.0), (60.0, 60.0), (0.0, 60.0)]
                .iter()
                .map(|&(x, y)| PathVertex {
                    x,
                    y,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                })
                .collect(),
            effective_areas: Vec::new(),
        };
        let mut s = filled_rect(100.0, 100.0, 60.0, 60.0, RED);
        s.kind = Kind::Path;
        s.path = Some(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![square],
        });
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Mid-edge: 4.5 outside the square, within the 6-unit dilate → covered.
        assert_px_close(read_px(&mut surface, 95, 130), [0, 0, 0, 255], 6, "dilated edge",
    );
        // 7.5 outside → past the dilate radius → empty.
        assert_px_close(read_px(&mut surface, 92, 130), [0, 0, 0, 0], 2, "past dilate",
    );
        // Corner (95,95): Chebyshev (4.5, 4.5) < 6 → covered — documents the
        // BOXY corner the morphological fallback produces (rect-family kinds
        // avoid exactly this via the geometric route).
        assert_px_close(read_px(&mut surface, 95, 95), [0, 0, 0, 255], 6, "boxy corner",
    );
    }

    // ── (c) stroke-only shapes shadow their stroke geometry (re-baseline) ─

    #[test]
    fn stroke_only_shape_shadows_the_stroke_ring_not_the_bbox() {
        // Rect (100,100) 100×100, NO fill, center stroke w=8, shadow offset
        // (20,0), radius 0. The shadow is the translated RING — the interior
        // must stay EMPTY (TS today wrongly fills the whole primitive/bbox;
        // re-baseline, matrix §3).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Center)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Translated left band x ∈ [116, 124].
        assert_px_close(read_px(&mut surface, 118, 150), [0, 0, 0, 255], 2, "ring band",
    );
        // RE-BASELINE DISCRIMINATOR: the translated interior is EMPTY.
        assert_eq!(read_px(&mut surface, 170, 150), [0, 0, 0, 0], "interior empty");
        // Translated right band x ∈ [216, 224].
        assert_px_close(read_px(&mut surface, 218, 150), [0, 0, 0, 255], 2, "right band",
    );
        // Before the band → empty.
        assert_eq!(read_px(&mut surface, 110, 150), [0, 0, 0, 0], "before band");
    }

    #[test]
    fn stroke_only_outside_alignment_ring_excludes_the_interior() {
        // Outside stroke w=8 → ring strictly outside the outline: translated
        // left band x ∈ [112, 120]; just inside the outline → empty.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        assert_px_close(read_px(&mut surface, 114, 150), [0, 0, 0, 255], 2, "outside band",
    );
        assert_eq!(read_px(&mut surface, 122, 150), [0, 0, 0, 0], "inside outline empty");
    }

    #[test]
    fn shadow_alpha_folds_color_alpha_and_world_opacity() {
        // rgba 0x00FF0080 (green, packed α 128/255) × world 0.5 → 0.251 → 64.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(0x00FF0080, (0.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 0.5);
        assert_px_close(
            read_px(&mut surface, 150, 150),
            [0, 255, 0, 64],
            3,
            "color α × world opacity",
        );
    }

    // ── shadows draw UNDER the body, in effect-array order ───────────────

    #[test]
    fn shadows_paint_under_the_body_in_array_order() {
        // TS parity (applyEffects.ts): each shadow container is inserted
        // before the main graphics — stacking [shadow0, shadow1, body], so
        // the FIRST effect is bottom-most and the body covers both. Red rect
        // with shadow A (blue, offset (120,0)) then B (green, offset (60,0)),
        // radius 0 each.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![
            drop_shadow(0x0000FFFF, (120.0, 0.0), 0.0, 0.0),
            drop_shadow(0x00FF00FF, (60.0, 0.0), 0.0, 0.0),
        ];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // Overlap of A and B (x ∈ [220,260]): B is LATER in the array → on
        // top of A → green.
        assert_px_close(read_px(&mut surface, 240, 150), [0, 255, 0, 255], 2, "B over A",
    );
        // A-only region (x ∈ (260,320]) → blue.
        assert_px_close(read_px(&mut surface, 280, 150), [0, 0, 255, 255], 2, "A only",
    );
        // B-only region outside the body (x ∈ (200,220)) → green.
        assert_px_close(read_px(&mut surface, 210, 150), [0, 255, 0, 255], 2, "B only",
    );
        // The body paints OVER its shadows.
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 2, "body on top",
    );
    }

    // ── (d) layer blur: σ = r/2, wraps the node AND its children ─────────

    #[test]
    fn layer_blur_sigma_is_radius_half() {
        // Red rect, blur radius 8 → σ = 4: same Gaussian-CDF profile as the
        // shadow test, but on the body's own edge.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![layer_blur(8.0)];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        assert_px_close(read_px(&mut surface, 99, 150), [255, 0, 0, 115], 8, "near edge",
    );
        // Sigma discriminator (see the shadow sigma test): 33 vs 48.
        assert_px_close(read_px(&mut surface, 95, 150), [255, 0, 0, 33], 7, "σ = r/2",
    );
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 2, "core");
    }

    #[test]
    fn layer_blur_on_a_container_blurs_its_children() {
        // BLUR-CHILDREN DECISION pin (TS evidence in the paint.rs module
        // note): a frame's blur applies to its children too. Non-clipping
        // frame with blur 8; child rect LOCAL (150,0) → world (250,100),
        // entirely OUTSIDE the frame body — its edge must still blur.
        let mut pool = ShapesPool::new();
        let mut f = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        f.kind = Kind::Frame;
        f.effects = vec![layer_blur(8.0)];
        pool.upsert(f);
        let mut child = filled_rect(150.0, 0.0, 50.0, 50.0, RED);
        child.id = 2;
        child.parent = 1;
        pool.upsert(child);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // 4.5 px past the child's right edge (world 300): a HARD edge (child
        // excluded from the blur layer) would read 0 here; the blurred edge
        // reads Φ(−1.125) ≈ 33.
        assert_px_close(read_px(&mut surface, 304, 125), [255, 0, 0, 33], 8, "child blurred",
    );
        // Child core (≥ 5σ from its edges) stays solid.
        assert_px_close(read_px(&mut surface, 275, 125), [255, 0, 0, 255], 3, "child core",
    );
    }

    // ── (e) Per-effect shadow LOD: perceptible shadow stays, blur never gates ─

    #[test]
    fn perceptible_shadow_stays_below_global_lod_and_blur_never_gates() {
        // PER-EFFECT shadow LOD (the fix): a shadow is judged on ITS OWN footprint,
        // not a single global zoom flag. Shape A's crisp shadow (offset 40 →
        // footprint 40 world) is 8 device px at scale 0.2 — perceptible — so it STAYS,
        // even though 0.2 is below the old global LOD_SHADOWS (0.25) that used to drop
        // EVERY shadow. Shape B's blur is NEVER gated (it changes the shape's own
        // look, not a cast shadow). (A genuinely tiny shadow still drops — see
        // `tiny_shadow_still_drops_far_zoom_out`.)
        let mut pool = ShapesPool::new();
        // A: shadowed rect — crisp shadow offset (0,40).
        let mut a = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        a.effects = vec![drop_shadow(BLACK, (0.0, 40.0), 0.0, 0.0)];
        pool.upsert(a);
        // B: blurred rect — radius 40 → σ 20 world.
        let mut b = filled_rect(300.0, 100.0, 100.0, 100.0, RED);
        b.id = 2;
        b.effects = vec![layer_blur(40.0)];
        pool.upsert(b);

        // scale 0.2 < LOD_SHADOWS (0.25): the PERCEPTIBLE shadow still paints.
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Shadow-only region below body A: device silhouette (20,28)-(40,48).
        assert_px_close(read_px(&mut surface, 30, 44), [0, 0, 0, 255], 2, "perceptible shadow stays at 0.2",
    );
        // The blur STAYS: B device (60,20)-(80,40), σ_dev = 20·0.2 = 4 → 4.5 px left
        // of the edge reads Φ(−1.125) ≈ 33, not 0 (no blur) and not 255.
        assert_px_close(read_px(&mut surface, 55, 30), [255, 0, 0, 33], 8, "blur never gated",
    );
    }

    // ── (e2) Per-effect shadow LOD: a BIG shadow on a tiny shape survives ────

    #[test]
    fn big_drop_shadow_survives_far_zoom_out() {
        // The reported bug: a TINY shape with a HUGE drop shadow. 8×8 body, black
        // shadow spread 100 (footprint radius+spread+offset = 8+100+0 = 108 world
        // px). Rendered at scale 0.2 — BELOW the old global LOD_SHADOWS (0.25) that
        // dropped EVERY shadow regardless of size. The shadow's on-screen footprint
        // is 108 × 0.2 ≈ 22 device px — nowhere near imperceptible — so the
        // per-effect gate MUST keep painting it. (Before: the global flag killed it,
        // and a clearly-visible 22 px shadow vanished the instant you zoomed past
        // 0.25 — exactly the two screenshots.)
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(256.0, 256.0, 8.0, 8.0, 0xFFFFFFFF);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 8.0, 100.0)];
        pool.upsert(s);
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Body center world (260,260) → device (52,52), ~1.6 px. Probe 12 px above,
        // inside the shadow's grown silhouette (spread 100 world = 20 device px) but
        // clear of the body → solid black shadow core.
        assert_px_close(read_px(&mut surface, 52, 40), [0, 0, 0, 255], 6, "big shadow survives far zoom-out",
    );
    }

    #[test]
    fn tiny_shadow_still_drops_far_zoom_out() {
        // The perf side of the per-effect gate: a SMALL shadow (footprint 8 world:
        // radius 8, no spread/offset) at scale 0.2 is 8 × 0.2 = 1.6 device px — below
        // the ~4 px perceptibility floor AND below the global threshold — so it is
        // still dropped (the zoom-out perf win is preserved for the many tiny
        // shadows). Only genuinely-large casts survive.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        // Small footprint: radius 8, no offset/spread → 8 world px.
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 8.0, 0.0)];
        pool.upsert(s);
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Body device (20,20)-(40,40); the 1.6 px halo is imperceptible. Just outside
        // the body edge reads transparent (shadow dropped).
        assert_eq!(read_px(&mut surface, 30, 44), [0, 0, 0, 0], "tiny shadow dropped far zoom-out");
    }

    // ── tile-boundary continuity (CropRect: None + AABB padding) ─────────

    #[test]
    fn shadow_is_continuous_across_a_tile_boundary() {
        // Shadowed rect straddling the x = 512 tile seam: rect (470,100)
        // 100×100, shadow radius 16 (σ 8), no offset. The shadow band above
        // the top edge must read the SAME value on both sides of the seam —
        // adjacent world pixels (511.5, 90.5) in tile (0,0) and (512.5, 90.5)
        // in tile (1,0).
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(470.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 16.0, 0.0)];
        pool.upsert(s);

        let vp = test_viewport();
        let mut t0 = tile_surface(&pool, (0, 0), &vp);
        let mut t1 = tile_surface(&pool, (1, 0), &vp);
        // d = 9.5 above the edge → Φ(−9.5/8) ≈ 0.118 → α ≈ 30.
        let a = read_px(&mut t0, 511, 90);
        let b = read_px(&mut t1, 0, 90);
        assert!(a[3] > 15, "tile 0 lost the shadow at the seam: {a:?}");
        assert!(b[3] > 15, "tile 1 lost the shadow at the seam: {b:?}");
        for c in 0..4 {
            let d = (a[c] as i16 - b[c] as i16).abs();
            assert!(d <= 3, "seam discontinuity on channel {c}: {a:?} vs {b:?}");
        }
    }

    // ── step 1b: painted-reach cull (paint-side twin) ─────────────────────

    #[test]
    fn painted_reach_unculls_stroke_and_shadow_overhang() {
        // Both shapes' BODIES miss tile (0,0) entirely — only their painted
        // reach (outside stroke band / offset shadow) crosses back into it.
        // Pre-C.1 the body-rect cull skipped them (the KNOWN CULLING GAP).
        let mut pool = ShapesPool::new();
        // Body at x ∈ [516, 616]; outside stroke w=8 → band x ∈ [508, 516].
        let mut stroked = filled_rect(516.0, 100.0, 100.0, 100.0, 0);
        stroked.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Outside)];
        pool.upsert(stroked);
        // Body at x ∈ [530, 630]; shadow offset (−30,0) → x ∈ [500, 600].
        let mut shadowed = filled_rect(530.0, 300.0, 100.0, 100.0, RED);
        shadowed.id = 2;
        shadowed.effects = vec![drop_shadow(BLACK, (-30.0, 0.0), 0.0, 0.0)];
        pool.upsert(shadowed);

        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        assert_px_close(read_px(&mut surface, 510, 150), [255, 0, 0, 255], 2, "stroke overhang",
    );
        assert_px_close(read_px(&mut surface, 505, 350), [0, 0, 0, 255], 2, "shadow overhang",
    );
    }

    // ── step 1b: painted_outset (the shared reach function) ──────────────

    #[test]
    fn painted_outset_covers_the_filter_write_extent() {
        // P3: the scalar folds the per-side reach by max. DropShadow r=8
        // offset (0,4) spread 2 → grow = 2 + 1.5·8 = 14 → sides [l 14, t 10,
        // r 14, b 18] → scalar 18 (the bottom, where the offset pushes the
        // 3σ tail). The world AABB widens by the scalar bound to
        // (82, 82, 46, 46) for a 10×10 shape at (100,100).
        let mut s = filled_rect(100.0, 100.0, 10.0, 10.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 4.0), 8.0, 2.0)];
        assert_eq!(painted_outset_per_side(&s), [14.0, 10.0, 14.0, 18.0]);
        assert_eq!(painted_outset(&s), 18.0);
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let aabb = pool
            .world_aabb(1, &Modifiers::new())
            .unwrap()
            .outset(18.0);
        assert_eq!((aabb.x, aabb.y, aabb.w, aabb.h), (82.0, 82.0, 46.0, 46.0));

        // Layer blur writes to 3σ = 1.5·radius, symmetric on every side.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.effects = vec![layer_blur(10.0)];
        assert_eq!(painted_outset_per_side(&s), [15.0; 4]);
        assert_eq!(painted_outset(&s), 15.0);

        // Stroke outset (engine getNodeStrokeOutset): inside → 0,
        // center → w/2, outside → w; max over VISIBLE strokes.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Inside)];
        assert_eq!(painted_outset(&s), 0.0);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), 3.0);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Outside)];
        assert_eq!(painted_outset(&s), 6.0);
        let mut hidden = solid_stroke(RED, 50.0, StrokePosition::Outside);
        hidden.visible = false;
        s.strokes = vec![hidden, solid_stroke(RED, 6.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), 3.0);

        // Stroke outset + effect write-extent SUM per side: the shadow of a
        // stroke ring reaches stroke_outset + shadow reach past the box —
        // a max would under-cover the band. Sides = 20 + [14, 10, 14, 18].
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.strokes = vec![solid_stroke(RED, 20.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (0.0, 4.0), 8.0, 2.0)];
        assert_eq!(painted_outset_per_side(&s), [34.0, 30.0, 34.0, 38.0]);
        assert_eq!(painted_outset(&s), 38.0);
    }

    #[test]
    fn per_side_reach_is_asymmetric_and_ignores_inward_effects() {
        // Offset pushes the write extent to one side; the back side shrinks to
        // zero when the offset exceeds the grow. Shadow off (30, 0), r=8, s=2:
        // grow = 14 → left max(0, −30+14) = 0, right 44, top/bottom 14.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.effects = vec![drop_shadow(BLACK, (30.0, 0.0), 8.0, 2.0)];
        assert_eq!(painted_outset_per_side(&s), [0.0, 14.0, 44.0, 14.0]);

        // Inner shadow is SrcIn-clipped to the silhouette; backgroundBlur
        // draws only inside the silhouette — neither reaches outward.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.effects = vec![inner_shadow(BLACK, (10.0, 10.0), 20.0, 5.0)];
        assert_eq!(painted_outset_per_side(&s), [0.0; 4]);
        assert_eq!(painted_outset(&s), 0.0);
    }

    #[test]
    fn blur_write_reach_is_three_sigma() {
        // Lockstep guard: the reach's 1.5·radius IS 3 × `shadow_sigma(radius)`
        // (σ = radius/2). If the σ mapping ever changes, this fails and the
        // reach must follow — the write extent and the filter can't drift.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.effects = vec![layer_blur(20.0)];
        assert_eq!(painted_outset(&s), 3.0 * shadow_sigma(20.0));
    }

    #[test]
    fn painted_outset_covers_arrowhead_reach() {
        // Arrow with a head + a visible stroke → at least ARROWHEAD_LENGTH
        // (the wings/dots draw past the polyline bbox — the documented
        // culling gap, closed in C.1 step 1b).
        let mut s = filled_rect(0.0, 0.0, 100.0, 0.0, 0);
        s.kind = Kind::Arrow;
        s.points = Some(PointsData {
            start_endpoint: EndpointKind::None,
            end_endpoint: EndpointKind::Arrow,
            points: vec![(0.0, 0.0), (100.0, 0.0)],
        });
        s.strokes = vec![solid_stroke(RED, 2.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), ARROWHEAD_LENGTH);

        // No visible stroke → heads never paint → no arrowhead reach.
        let mut bare = s.clone();
        bare.strokes.clear();
        assert_eq!(painted_outset(&bare), 0.0);

        // No heads → just the stroke band.
        let mut headless = s.clone();
        headless.points.as_mut().unwrap().end_endpoint = EndpointKind::None;
        assert_eq!(painted_outset(&headless), 1.0);
    }

    #[test]
    fn stroke_ring_shadow_band_is_not_culled_by_a_max_reach() {
        // Stroke-only rect (NO fill): outside stroke w=8 → right ring band at
        // x ∈ [488, 496]; dropShadow offset (20,0) r=0 spread 0 translates it
        // to x ∈ [508, 516] — up to stroke_outset + offset = 28 past the box
        // edge (488). The former max(8, 20) = 20 reach pinned the outset AABB
        // at 488 + 20 = 508 < 512, silently culling the shape from tile (1,0)
        // and clipping the band's outer region. The engine-parity SUM (28)
        // schedules it.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(388.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        assert_eq!(painted_outset(&s), 28.0);
        pool.upsert(s);

        // World (514.5, 150.5): inside the band's OUTER region (+26 past the
        // box edge, between the old +20 reach and the true +28), inside
        // tile (1,0). Under the max it read transparent.
        let mut surface = tile_surface(&pool, (1, 0), &test_viewport());
        assert_px_close(read_px(&mut surface, 2, 150), [0, 0, 0, 255], 2, "outer band paints",
    );
    }

    #[test]
    fn text_stroke_extends_painted_outset() {
        // B.12: a Kind::Text node paints its strokes as a stroked foreground
        // over the glyphs, reaching ~stroke width past the box. The reach must
        // fold that in so the tile scheduler doesn't under-cull a stroked
        // heading's overhang. Same shape, with/without a visible stroke.
        let plain = Shape {
            id: 1,
            kind: Kind::Text,
            x: 100.0,
            y: 100.0,
            w: 200.0,
            h: 40.0,
            ..Shape::default()
        };
        let mut stroked = plain.clone();
        stroked.strokes = vec![solid_stroke(BLACK, 8.0, StrokePosition::Center)];

        assert_eq!(painted_outset(&plain), 0.0, "no stroke → no reach");
        assert!(
            painted_outset(&stroked) > painted_outset(&plain),
            "visible text stroke must widen painted_outset (got {} vs {})",
            painted_outset(&stroked),
            painted_outset(&plain),
        );
    }

    // ── (C.2) inner shadow: SVG-filter chain, alpha honored, choke ────────

    #[test]
    fn inner_shadow_darkens_inside_the_offset_edge_alpha_honored() {
        // Rect (100,100) 100×100, inner shadow radius 8 → σ = 4, offset (0,2),
        // black α ≈ 0.8. The chain inverts the offset+blurred SOURCE alpha
        // (white copy of the alpha, shifted DOWN by 2, then SrcOut tint →
        // shadow = color × (1 − copy)). The +2 offset pushes the copy down, so
        // the region just inside the TOP edge loses copy coverage → 1 − copy is
        // large → the shadow is STRONGEST at the top (the edge the offset comes
        // FROM), and weaker at the bottom interior edge.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000CC, (0.0, 2.0), 8.0, 0.0)]; // α = 0xCC = 204/255 ≈ 0.8
        let mut surface = inner_shadow_over_body_surface(&s, 0, 1.0);

        // local y = 2 (world 102): the offset+blurred inverse near the top edge
        // reads α ≈ 93 with the honored 0.8 tint.
        // ALPHA DISCRIMINATOR: the chain is LINEAR in the tint alpha (the
        // color_filter SrcOut multiplies it), so today's TS hardcoded 0.5 would
        // read 93 × (0.5/0.8) ≈ 58 here — outside this ±10 band. The honored
        // 0.8 reads ≈ 93.
        assert_px_close(read_px(&mut surface, 150, 102), [0, 0, 0, 93], 10, "top band α honored",
    );
        // 2 px deeper (world 104): the Gaussian band falls off → α ≈ 58.
        assert_px_close(read_px(&mut surface, 150, 104), [0, 0, 0, 58], 8, "Gaussian profile inside",
    );
        // Center (local 50,50): copy_alpha ≈ 1 → inverse ≈ 0 → transparent.
        assert_eq!(read_px(&mut surface, 150, 150), [0, 0, 0, 0], "center transparent");
        // OUTSIDE the silhouette (world 95 < 100): SrcIn clips → nothing.
        assert_eq!(read_px(&mut surface, 95, 150), [0, 0, 0, 0], "outside silhouette clipped");
        // OFFSET ASYMMETRY: world 198 (local y = 98, 2 px above the bottom
        // edge) reads ≈ 42 — present, but markedly weaker than the top's 93.
        // The directional +2 offset is observable.
        let bottom = read_px(&mut surface, 150, 198);
        assert!(bottom[3] < 70, "bottom interior edge weaker than the top (offset direction): {bottom:?}");
    }

    #[test]
    fn inner_shadow_spread_chokes_the_lit_area() {
        // CHOKE (D3 inner): positive spread DILATES the inverse → grows the
        // shadowed band inward → CONTRACTS the lit (un-shadowed) interior. Same
        // rect, NO offset (symmetric), radius 8 (σ 4), black opaque. Compare a
        // pixel ≈ 7 px inside the top edge — near-lit at spread 0, clearly
        // shadowed once the band dilates 4 px inward.
        let base = filled_rect(100.0, 100.0, 100.0, 100.0, RED);

        // world 107 (local y = 7, ≈ 1.75σ in): at spread 0 the inverse band has
        // nearly fallen off → α ≈ 9 (near-lit).
        let mut s0 = base.clone();
        s0.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 8.0, 0.0)];
        let mut surf0 = inner_shadow_over_body_surface(&s0, 0, 1.0);
        let lit = read_px(&mut surf0, 150, 107);
        assert!(lit[3] <= 20, "spread 0: pixel is near-lit (band fell off): {lit:?}");

        // spread 4: the inverse dilates 4 px inward, shifting the band's
        // strong region ≈ 4 px deeper, so the SAME pixel now reads α ≈ 53 →
        // the lit area is choked.
        let mut s4 = base.clone();
        s4.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 8.0, 4.0)];
        let mut surf4 = inner_shadow_over_body_surface(&s4, 0, 1.0);
        let choked = read_px(&mut surf4, 150, 107);
        assert!(
            choked[3] >= lit[3] + 25,
            "spread 4 must choke the lit area (darker at the same pixel): \
             lit {lit:?} vs choked {choked:?}"
        );
    }

    #[test]
    fn inner_shadow_on_rrect_clips_to_the_rounded_corner() {
        // Rrect (100,100) 100×100 r=10, inner shadow radius 0 (crisp), spread 4,
        // black opaque, no offset. With radius 0 the inverse is the source
        // silhouette's complement dilated 4 px inward then SrcIn-clipped — a
        // 4-px crisp band hugging the ROUNDED outline. The corner curvature is
        // preserved by the SrcIn clip to the rrect silhouette.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.corner_radius = [10.0; 4];
        s.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 0.0, 4.0)];
        let mut surface = inner_shadow_over_body_surface(&s, 0, 1.0);

        // Just OUTSIDE the rounded TL corner (world 102,102): local (2,2),
        // distance from the arc center (10,10) ≈ 11.3 > 10 → outside the rrect
        // silhouette → SrcIn clips → transparent (the corner is ROUND, not
        // square — a rect silhouette would paint here).
        assert_eq!(read_px(&mut surface, 102, 102), [0, 0, 0, 0], "rounded corner clipped");
        // Mid-top-edge band, 2 px inside (world 150,102): inside the 4-px choke
        // band → shadowed.
        let band = read_px(&mut surface, 150, 102);
        assert!(band[3] >= 200, "top-edge band is shadowed: {band:?}");
        // Center stays lit (≫ 4 px from every edge).
        assert_eq!(read_px(&mut surface, 150, 150), [0, 0, 0, 0], "center lit");
    }

    #[test]
    fn inner_shadow_paints_over_the_fill() {
        // ORDER (e): an inner shadow paints OVER the body fill — a fill pixel
        // near the offset edge is DARKENED by the shadow, not the other way
        // round. Red body, black inner shadow radius 8 offset (0,2) α 0.8;
        // over-body surface composites body first, then the shadow.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000CC, (0.0, 2.0), 8.0, 0.0)];
        let mut surface = inner_shadow_over_body_surface(&s, RED, 1.0);

        // Top band (world 150,102): red under black α ≈ 0.4 → SrcOver:
        // r = 255·(1−0.4) = 153, fully opaque. The shadow darkened the fill.
        let px = read_px(&mut surface, 150, 102);
        assert!(px[0] < 200 && px[0] > 100, "fill darkened by the shadow: {px:?}");
        assert_eq!(px[3], 255, "body keeps full alpha");
        // Center fill is untouched red (shadow ≈ 0 there).
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 3, "center fill intact",
    );
    }

    #[test]
    fn inner_shadow_folds_world_opacity_into_the_tint() {
        // world_opacity rides on the TINT color, not the source paint alpha
        // (the SrcOut inversion is non-linear in source alpha). Black opaque
        // inner shadow radius 8 offset (0,2), world 0.5 → at local y=2 the
        // α = (1.0 × 0.5) × Φ(0) = 0.25 → 64.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000FF, (0.0, 2.0), 8.0, 0.0)];
        let mut surface = inner_shadow_over_body_surface(&s, 0, 0.5);
        assert_px_close(read_px(&mut surface, 150, 102), [0, 0, 0, 64], 8, "world opacity in tint",
    );
    }

    #[test]
    fn inner_shadows_paint_over_the_body_in_array_order() {
        // TS parity (applyEffects.ts): inner shadow containers are APPENDED, so
        // they paint OVER the body AND in ARRAY order with the LAST top-most.
        // Two crisp inner shadows (radius 0) on a red rect: A = green choke 30
        // (no offset), B = blue choke 10. Both hug the edges; in their overlap
        // band (the inner 10-px ring) B is later → on top → blue.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![
            inner_shadow(0x00FF00FF, (0.0, 0.0), 0.0, 30.0),
            inner_shadow(0x0000FFFF, (0.0, 0.0), 0.0, 10.0),
        ];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // 5 px inside the top edge (world 150,105): inside BOTH bands → B
        // (blue) is array-last → top-most.
        assert_px_close(read_px(&mut surface, 150, 105), [0, 0, 255, 255], 3, "B over A",
    );
        // 20 px inside (world 150,120): inside A (choke 30) but OUTSIDE B
        // (choke 10) → green only.
        assert_px_close(read_px(&mut surface, 150, 120), [0, 255, 0, 255], 3, "A only",
    );
        // Center (≫ 30 px from edges) → bare red body, no shadow.
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 3, "body shows in center",
    );
    }

    #[test]
    fn perceptible_inner_shadow_stays_below_global_lod() {
        // Per-effect LOD applies to inner shadows too: a spread-30 inner shadow
        // (footprint 30 world = 6 device px at scale 0.2) is perceptible, so it STAYS
        // below the old global LOD_SHADOWS (0.25) that used to drop every shadow. Red
        // rect with a strong crisp inner shadow (choke 30, no offset, opaque black).
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 0.0, 30.0)];
        pool.upsert(s);

        // scale 0.2 < LOD_SHADOWS (0.25): the 6 px choke is perceptible → STAYS. Body
        // spans device (20,20)-(40,40); 4 px inside the top edge = device (30,24)
        // ← world (150,120), within the choke band → darkened (NOT bare red).
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        let px = read_px(&mut surface, 30, 24);
        assert!(px[0] < 120, "perceptible inner shadow stays at 0.2 (edge darkened): {px:?}");
    }

    // ── golden: composite effects scene ──────────────────────────────────

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("effects_paint.png")
    }

    /// Composite scene covering every C.1 surface: σ = r/2 shadow, geometric
    /// rrect spread, ellipse spread, stroke-ring shadow, layer blur, blurred
    /// container with a protruding child, path-kind dilate spread, and the
    /// two-shadow array order. All within tile (0,0) at scale 1.
    fn build_effects_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();

        let mut a = filled_rect(30.0, 30.0, 100.0, 80.0, 0xFFFFFFFF);
        a.id = 1;
        a.effects = vec![drop_shadow(0x0000007F, (0.0, 4.0), 8.0, 0.0)];
        pool.upsert(a);

        let mut b = filled_rect(200.0, 40.0, 100.0, 80.0, RED);
        b.id = 2;
        b.corner_radius = [10.0; 4];
        b.effects = vec![drop_shadow(BLACK, (10.0, 10.0), 0.0, 6.0)];
        pool.upsert(b);

        let mut c = filled_rect(360.0, 40.0, 100.0, 80.0, 0x33CC66FF);
        c.id = 3;
        c.kind = Kind::Ellipse;
        c.effects = vec![drop_shadow(BLACK, (0.0, 6.0), 4.0, 6.0)];
        pool.upsert(c);

        let mut d = filled_rect(40.0, 200.0, 100.0, 80.0, 0);
        d.id = 4;
        d.strokes = vec![solid_stroke(0x0D99FFFF, 6.0, StrokePosition::Center)];
        d.effects = vec![drop_shadow(BLACK, (8.0, 8.0), 4.0, 0.0)];
        pool.upsert(d);

        let mut e = filled_rect(220.0, 200.0, 100.0, 80.0, RED);
        e.id = 5;
        e.effects = vec![layer_blur(8.0)];
        pool.upsert(e);

        let mut f = filled_rect(360.0, 200.0, 80.0, 80.0, 0xE8E8E8FF);
        f.id = 6;
        f.kind = Kind::Frame;
        f.effects = vec![layer_blur(6.0)];
        pool.upsert(f);
        let mut child = filled_rect(60.0, 20.0, 50.0, 40.0, 0x0D99FFFF);
        child.id = 7;
        child.parent = 6;
        pool.upsert(child);

        let square = SubPath {
            closed: true,
            vertices: [(0.0, 0.0), (80.0, 0.0), (80.0, 80.0), (0.0, 80.0)]
                .iter()
                .map(|&(x, y)| PathVertex {
                    x,
                    y,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                })
                .collect(),
            effective_areas: Vec::new(),
        };
        let mut g = filled_rect(60.0, 360.0, 80.0, 80.0, 0xFFAA00FF);
        g.id = 8;
        g.kind = Kind::Path;
        g.path = Some(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![square],
        });
        g.effects = vec![drop_shadow(BLACK, (6.0, 6.0), 0.0, 6.0)];
        pool.upsert(g);

        let mut h = filled_rect(240.0, 360.0, 80.0, 80.0, 0xFFFFFFFF);
        h.id = 9;
        h.effects = vec![
            drop_shadow(0x0000FFFF, (90.0, 0.0), 0.0, 0.0),
            drop_shadow(0x00FF00FF, (45.0, 0.0), 0.0, 0.0),
        ];
        pool.upsert(h);

        pool
    }

    #[test]
    fn effects_scene_matches_golden() {
        let pool = build_effects_scene();
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        let image = surface.image_snapshot();
        let png = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let path = golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("effects_scene_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        // A missing golden FAILS (it is committed); regenerate explicitly with
        // UPDATE_GOLDEN=1 — never silently.
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }

    // ── golden: inner-shadow scene (C.2) ─────────────────────────────────

    fn inner_shadow_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("inner_shadow.png")
    }

    /// Dedicated inner-shadow scene — every C.2 surface, each shape's body a
    /// solid fill so the recessed look reads clearly. All within tile (0,0) at
    /// scale 1. Kept SEPARATE from `effects_paint.png` (which has no inner
    /// shadows) so the drop-shadow golden stays binary-identical.
    fn build_inner_shadow_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();

        // A: light rect, soft inner shadow pushed DOWN — recessed top edge.
        let mut a = filled_rect(30.0, 30.0, 120.0, 100.0, 0xE8E8E8FF);
        a.id = 1;
        a.effects = vec![inner_shadow(0x000000B0, (0.0, 6.0), 12.0, 0.0)];
        pool.upsert(a);

        // B: rrect r=18, inner shadow offset down-right + choke — band hugs the
        // rounded corners.
        let mut b = filled_rect(190.0, 30.0, 120.0, 100.0, 0xFFFFFFFF);
        b.id = 2;
        b.corner_radius = [18.0; 4];
        b.effects = vec![inner_shadow(0x1A1A40CC, (4.0, 4.0), 10.0, 4.0)];
        pool.upsert(b);

        // C: ellipse with a soft uniform inner shadow — a recessed disc.
        let mut c = filled_rect(350.0, 30.0, 110.0, 100.0, 0x33CC66FF);
        c.id = 3;
        c.kind = Kind::Ellipse;
        c.effects = vec![inner_shadow(0x003311CC, (0.0, 0.0), 14.0, 0.0)];
        pool.upsert(c);

        // D: crisp choke (radius 0, spread 8) — sharp inset ring inside a flat
        // colored rect.
        let mut d = filled_rect(40.0, 190.0, 120.0, 100.0, 0xFFAA00FF);
        d.id = 4;
        d.effects = vec![inner_shadow(0x553300FF, (0.0, 0.0), 0.0, 8.0)];
        pool.upsert(d);

        // E: two stacked inner shadows (array order) — outer green choke, inner
        // blue choke; the LAST sits top-most in the inner ring.
        let mut e = filled_rect(200.0, 190.0, 120.0, 100.0, 0xFF3344FF);
        e.id = 5;
        e.effects = vec![
            inner_shadow(0x00AA00C0, (0.0, 0.0), 4.0, 22.0),
            inner_shadow(0x0033FFC0, (0.0, 0.0), 4.0, 8.0),
        ];
        pool.upsert(e);

        // F: a drop shadow AND an inner shadow on the same shape — drop UNDER
        // the body, inner OVER it (the full effect-order stack in one shape).
        let mut f = filled_rect(360.0, 190.0, 110.0, 100.0, 0x6699FFFF);
        f.id = 6;
        f.corner_radius = [10.0; 4];
        f.effects = vec![
            drop_shadow(0x00000080, (6.0, 6.0), 8.0, 0.0),
            inner_shadow(0x001133D0, (0.0, 5.0), 10.0, 0.0),
        ];
        pool.upsert(f);

        // G: translucent inner shadow over a saturated fill — alpha honored
        // (re-baseline; TS would clamp to 0.5).
        let mut g = filled_rect(60.0, 350.0, 120.0, 100.0, 0x9933CCFF);
        g.id = 7;
        g.effects = vec![inner_shadow(0x00000066, (3.0, 3.0), 16.0, 0.0)];
        pool.upsert(g);

        // H: inner shadow inside a non-clipping frame — the inner shadow is the
        // frame's OWN silhouette, drawn after its child (a small inset rect).
        let mut h = filled_rect(230.0, 350.0, 130.0, 100.0, 0xDDDDDDFF);
        h.id = 8;
        h.kind = Kind::Frame;
        h.effects = vec![inner_shadow(0x000000A0, (0.0, 0.0), 0.0, 6.0)];
        pool.upsert(h);
        let mut child = filled_rect(20.0, 20.0, 60.0, 50.0, 0xFF6600FF);
        child.id = 9;
        child.parent = 8;
        pool.upsert(child);

        pool
    }

    #[test]
    fn inner_shadow_scene_matches_golden() {
        let pool = build_inner_shadow_scene();
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        let image = surface.image_snapshot();
        let png = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let path = inner_shadow_golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("inner_shadow_scene_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }

    // ── backgroundBlur: a backdrop filter over the tile content beneath it ───

    fn background_blur(radius: f32) -> Effect {
        Effect { program: None,
            kind: EffectKind::BackgroundBlur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    /// A node with a TRANSLUCENT fill (fill opacity must be 1–99% for the
    /// frosted effect to be visible) and a visible backgroundBlur.
    fn backdrop_node(x: f32, y: f32, w: f32, h: f32, fill_rgba: u32, radius: f32) -> Shape {
        let mut s = filled_rect(x, y, w, h, fill_rgba);
        s.effects = vec![background_blur(radius)];
        s
    }

    /// Paint a 384² surface with a SHARP vertical color boundary (left half
    /// blue, right half red) at world x = `seam`, then run the ORDINARY paint
    /// walk over `pool` on top of it. That is the whole point of the design: a
    /// backgroundBlur node frosts whatever is already on the surface when the
    /// walk reaches it, so the seam here stands in for scene content painted
    /// earlier in the same walk. Identity transform (factor 1) so world == device.
    fn backdrop_over_split(pool: &ShapesPool, seam: f32) -> Surface {
        paint_over_split(pool, seam, &skia_safe::Matrix::new_identity(), 1.0, 384)
    }

    fn paint_over_split(
        pool: &ShapesPool,
        seam: f32,
        base: &skia_safe::Matrix,
        factor: f32,
        size: i32,
    ) -> Surface {
        let mut surface = surfaces::raster_n32_premul((size, size)).expect("raster surface");
        {
            let canvas = surface.canvas();
            canvas.clear(Color::TRANSPARENT);
            let mut blue = Paint::default();
            blue.set_color(Color::BLUE);
            canvas.draw_rect(Rect::new(0.0, 0.0, seam, size as f32), &blue);
            let mut red = Paint::default();
            red.set_color(Color::RED);
            canvas.draw_rect(Rect::new(seam, 0.0, size as f32, size as f32), &red);

            let roots: Vec<u32> = pool
                .children_of(crate::scene::shapes_pool::ROOT_PARENT)
                .to_vec();
            crate::render::paint::paint_export_root_slice(
                canvas,
                pool,
                &Modifiers::new(),
                &crate::render::EmptyImageProvider,
                &crate::render::instances::EmptyInstanceProvider,
                &crate::render::text::EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                &roots,
                base,
                factor,
            );
        }
        surface
    }

    #[test]
    fn background_blur_frosts_the_content_already_painted_beneath_it() {
        // A translucent node (50% white fill) over a SHARP blue|red seam at x=192,
        // backgroundBlur radius 40 → σ = 20. After the walk, the seam UNDER the
        // node must be a SMOOTH gradient (blue and red bleed across it) instead of
        // a hard edge — that is the whole observable effect.
        let mut pool = ShapesPool::new();
        // Node covers x ∈ [92, 292], straddling the seam; alpha 0x80 = 50%.
        pool.upsert(backdrop_node(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80, 40.0));
        let mut surface = backdrop_over_split(&pool, 192.0);

        // Each probe is compared against a CONTROL on its own side, deep enough
        // inside the node to sit beyond the blur's reach. An absolute threshold
        // cannot work here: the node's own 50% white fill already puts both
        // channels well above any fixed floor, so a test that only checked
        // "R and B are both high" would pass with the frost switched off
        // entirely. What only frosting can produce is a DIFFERENCE between a
        // pixel near the seam and one far from it on the same side.
        let near_left = read_px(&mut surface, 187, 192);
        let far_left = read_px(&mut surface, 110, 192);
        let near_right = read_px(&mut surface, 197, 192);
        let far_right = read_px(&mut surface, 274, 192);
        assert!(
            i16::from(near_left[0]) - i16::from(far_left[0]) > 30,
            "red bleeds LEFT across the seam: near {near_left:?} vs far {far_left:?}",
        );
        assert!(
            i16::from(near_right[2]) - i16::from(far_right[2]) > 30,
            "blue bleeds RIGHT across the seam: near {near_right:?} vs far {far_right:?}",
        );

        // Far ABOVE the node (y=20, well outside [92,292] vertically), 5 px left
        // of the seam: untouched → pure blue.
        let outside_blue = read_px(&mut surface, 187, 20);
        assert_eq!(outside_blue, [0, 0, 255, 255], "outside the node, left of seam stays pure blue");
        // 5 px right of the seam, above the node: pure red.
        let outside_red = read_px(&mut surface, 197, 20);
        assert_eq!(outside_red, [255, 0, 0, 255], "outside the node, right of seam stays pure red");
    }

    #[test]
    fn a_frosted_node_never_takes_the_fused_blur_shortcut() {
        // Fusion rides the layer-blur σ on the FILL paint instead of opening a
        // layer. That is invisible for an ordinary blurred chip, but a frosted
        // node ALSO opens a backdrop layer — fusing would blur the fills while
        // leaving the frost sharp, whereas the layered route blurs both. One
        // document must not render two ways depending on which route it takes.
        let mut s = filled_rect(0.0, 0.0, 100.0, 100.0, 0xFFFFFFFF);
        s.effects = vec![layer_blur(10.0)];
        assert!(
            fused_leaf_blur_sigma(&s, false).is_some(),
            "a plain blurred leaf still fuses",
        );

        s.effects = vec![layer_blur(10.0), background_blur(10.0)];
        assert_eq!(
            fused_leaf_blur_sigma(&s, false),
            None,
            "adding a backgroundBlur forces the layered route",
        );
    }

    #[test]
    fn blur_fusion_requires_one_normal_fill_and_no_other_body_drawables() {
    let mut node = filled_rect(0.0, 0.0, 100.0, 100.0, 0xFFFFFF80);
    node.effects = vec![layer_blur(28.0)];
    assert!(fused_leaf_blur_sigma(&node, false).is_some());
    node.fills.push(solid_fill(0xFF000080));
    assert_eq!(
        fused_leaf_blur_sigma(&node, false),
        None,
        "blur must filter the composite of multiple fills"
    );
    node.fills.pop();
    node.fills[0].blend_mode = BlendMode::Multiply;
    assert_eq!(
        fused_leaf_blur_sigma(&node, false),
        None,
        "fill blend operates inside the isolated blur source"
    );
    node.fills[0].blend_mode = BlendMode::Normal;
    for kind in [Kind::Text, Kind::Image, Kind::Instance] {
        node.kind = kind;
        assert_eq!(
            fused_leaf_blur_sigma(&node, false),
            None,
            "fill-mask blur cannot filter additional body drawables: {:?}",
            node.kind
        );
    }
    node.kind = Kind::Rect;
    node.fills.push(Fill {
        visible: false,
        ..solid_fill(0xFF000080)
    });
    assert!(
        fused_leaf_blur_sigma(&node, false).is_some(),
        "hidden fills do not contribute a second drawable"
    );
}

#[test]
fn layer_blur_filters_the_fill_composite_before_painting_the_parent() {
    for kind in [Kind::Rect, Kind::Ellipse] {
        for alpha in [255_u32, 127] {
            for (count, blend) in [
                (2, BlendMode::Normal),
                (3, BlendMode::Normal),
                (1, BlendMode::Multiply),
            ] {
                let mut node = filled_rect(64.0, 64.0, 96.0, 96.0, 0xEF1F4900 | alpha);
                node.kind = kind.clone();
                node.fills = vec![
                    Fill {
                        blend_mode: blend,
                        ..solid_fill(0xEF1F4900 | alpha)
                    };
                    count
                ];
                node.effects = vec![layer_blur(28.0)];
                let mut actual = surfaces::raster_n32_premul((256, 256)).unwrap();
                let mut expected = surfaces::raster_n32_premul((256, 256)).unwrap();
                for surface in [&mut actual, &mut expected] {
                    surface.canvas().clear(Color::from_rgb(41, 71, 103));
                }
                let paint_node = |canvas: &skia_safe::Canvas, shape: Shape| {
                    let mut pool = ShapesPool::new();
                    pool.upsert(shape);
                    crate::render::paint::try_paint_export_root_slice(
                        canvas,
                        &pool,
                        &Modifiers::new(),
                        &crate::render::EmptyImageProvider,
                        &crate::render::EmptyInstanceProvider,
                        &crate::render::EmptyTextLayoutProvider,
                        &crate::render::programs::NoPrograms,
                        &[1],
                        &skia_safe::Matrix::new_identity(),
                        1.0,
                    )
                    .unwrap();
                };
                paint_node(actual.canvas(), node.clone());
                node.effects.clear();
                let mut filter = Paint::default();
                filter.set_image_filter(skia_safe::image_filters::blur(
                    (14.0, 14.0),
                    None,
                    None,
                    None,
                ));
                expected
                    .canvas()
                    .save_layer(&skia_safe::canvas::SaveLayerRec::default().paint(&filter));
                paint_node(expected.canvas(), node);
                expected.canvas().restore();
                for y in [64, 80, 112, 160] {
                    for x in 32..196 {
                        let lhs = read_px(&mut actual, x, y);
                        let rhs = read_px(&mut expected, x, y);
                        for channel in 0..4 {
                            assert!(lhs[channel].abs_diff(rhs[channel]) <= 2,
                                "{kind:?} alpha={alpha} count={count} blend={blend:?} at ({x},{y}): {lhs:?} vs {rhs:?}");
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn an_ancestor_clip_crops_the_filter_result_without_removing_its_input_halo() {
    use crate::scene::paint_data::GradientStop;
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        kind: Kind::Frame,
        w: 64.0,
        h: 64.0,
        clip_content: true,
        ..Shape::default()
    });
    let mut child = filled_rect(66.0, 0.0, 32.0, 64.0, 0xFFFFFFFF);
    child.id = 2;
    child.parent = 1;
    // A constant gradient takes the general layer-filter route, so this pins
    // the behavior the deferred executor must preserve rather than mask fusion.
    child.fills[0].paint = PaintData::Linear {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: 0xFFFFFFFF,
            },
            GradientStop {
                position: 1.0,
                rgba: 0xFFFFFFFF,
            },
        ],
        angle: 0.0,
        transform: None,
    };
    child.effects = vec![layer_blur(16.0)];
    pool.upsert(child);
    let mut surface = surfaces::raster_n32_premul((128, 128)).unwrap();
    surface.canvas().clear(Color::TRANSPARENT);
    crate::render::paint::try_paint_export_root_slice(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &crate::render::EmptyImageProvider,
        &crate::render::EmptyInstanceProvider,
        &crate::render::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        &[1],
        &skia_safe::Matrix::new_identity(),
        1.0,
    )
    .unwrap();
    let inside = read_px(&mut surface, 60, 32);
    let outside = read_px(&mut surface, 66, 32);
    assert!(inside[3] > 20,
        "the source just beyond the ancestor clip still contributes to an inside blurred pixel: {inside:?}");
    assert_eq!(outside, [0, 0, 0, 0], "the result must stay clipped");
}

#[test]
fn only_a_background_blur_occupies_the_behind_body_scope() {
        // The selectivity guard, asked through the seam the paint walk uses: a
        // layer blur changes the node's OWN pixels and belongs to a different
        // scope, so asking `BehindBody` for it must open nothing.
        let mut layer_only = filled_rect(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80);
        layer_only.effects = vec![layer_blur(40.0)];
        let layer_eff = Modifiers::new().effective_local(&layer_only);
        let mut surface = surfaces::raster_n32_premul((8, 8)).expect("raster surface");
        assert_eq!(
            push_effect_layers_at(
                surface.canvas(),
                &layer_only,
                &layer_eff,
                EffectScope::BehindBody,
                f32::INFINITY,
                None,
            ),
            0,
            "a layer-blur-only node opens nothing behind its body",
        );

        let frosted = backdrop_node(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80, 40.0);
        let frosted_eff = Modifiers::new().effective_local(&frosted);
        let pushed = push_effect_layers_at(
            surface.canvas(),
            &frosted,
            &frosted_eff,
            EffectScope::BehindBody,
            f32::INFINITY,
            None,
        );
        assert_eq!(pushed, 2, "a backgroundBlur node opens its clip + layer");
        for _ in 0..pushed {
            surface.canvas().restore();
        }
    }

    #[test]
    fn background_blur_under_an_invisible_ancestor_frosts_nothing() {
        // The walk early-returns on an invisible node BEFORE recursing, so an
        // invisible ancestor hides its whole subtree — including the frost. Under
        // the old screen-space pass this cascade had to be re-implemented by hand;
        // here it is structural, and this test pins that it stays so.
        let mut pool = ShapesPool::new();
        let mut hidden_parent = filled_rect(0.0, 0.0, 400.0, 400.0, 0);
        hidden_parent.id = 1;
        hidden_parent.kind = Kind::Frame;
        hidden_parent.visible = false;
        pool.upsert(hidden_parent);
        let mut node = backdrop_node(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80, 40.0);
        node.id = 2;
        node.parent = 1;
        pool.upsert(node);

        let mut surface = backdrop_over_split(&pool, 192.0);

        // The seam stays SHARP everywhere the node would have frosted it — the
        // same probe points the positive test uses.
        let left = read_px(&mut surface, 162, 192);
        assert_eq!(left, [0, 0, 255, 255], "no frost: 30px left of seam stays pure blue: {left:?}");
        let right = read_px(&mut surface, 222, 192);
        assert_eq!(right, [255, 0, 0, 255], "no frost: 30px right of seam stays pure red: {right:?}");
    }

    #[test]
    fn background_blur_follows_the_node_transform() {
        // The frost is painted inside the node's own matrix scope, so it lands
        // wherever the walk places the node — no separate device CTM to keep in
        // step with the blit.
        let mut pool = ShapesPool::new();
        // Small node at world (40,40) 40×40, radius 20.
        pool.upsert(backdrop_node(40.0, 40.0, 40.0, 40.0, 0xFFFFFF80, 20.0));

        // factor 2 (scale 2), pan world (50, 50). Node world (40..80, 40..80)
        // → device: x = (40+50)*2 = 180 .. (80+50)*2 = 260; y = 180 .. 260. So the
        // node's device box is [180,260]² — its LEFT edge sits ON the seam (180).
        let base = skia_safe::Matrix::scale((2.0, 2.0))
            * skia_safe::Matrix::translate((50.0, 50.0));
        let mut surface = paint_over_split(&pool, 180.0, &base, 2.0, 512);

        // Inside the node, just right of the seam, against a control deeper in
        // where the blur cannot reach. The node's own 50% white fill puts blue at
        // 128 everywhere it covers, so an absolute floor here would hold with the
        // frost switched off; only the near-vs-far DIFFERENCE is something the
        // frost alone produces, and it appears only if the frost landed where the
        // node's matrix put it.
        let near_seam = read_px(&mut surface, 190, 220);
        let deep_inside = read_px(&mut surface, 250, 220);
        assert!(
            i16::from(near_seam[2]) - i16::from(deep_inside[2]) > 20,
            "the frost follows the node transform, so blue bleeds in only near the seam: \
             near {near_seam:?} vs deep {deep_inside:?}",
        );
    }

    // ── EFFECT POLICY MATRIX ─────────────────────────────────────────────────
    //
    // One row per effect kind, covering the decisions that are spread across the
    // paint walk, the reach budget, the tile bleed budget, the blur-fusion fast
    // path and the PDF emitter. Each of those sites answers for one kind in its
    // own file, so nothing today shows them together and nothing forces a new
    // kind to answer them all — a kind simply omitted from a site compiles and
    // silently does nothing there.
    //
    // The table is built through an EXHAUSTIVE match, so a fifth kind cannot be
    // added without stating its answers here, and the assertions read them back
    // from the real functions rather than from a copy of their logic.

    #[derive(Debug, PartialEq)]
    struct EffectPolicy {
        /// Widens the node's painted bounds, so tiles around it must schedule.
        widens_painted_bounds: bool,
        /// Reads or writes past the tile edge, so the bake needs a bleed margin.
        claims_tile_bleed: bool,
        /// Forces the layered blur route instead of the fused-fill shortcut.
        blocks_blur_fusion: bool,
        /// Still means the same thing when baked into an isolated offscreen
        /// surface — the component-instance snapshot.
        survives_isolation: bool,
        /// What the vector PDF emitter does with a node carrying it.
        pdf: PdfOutcome,
    }

    #[derive(Debug, PartialEq)]
    enum PdfOutcome {
        Vector,
        Rasterize,
        /// Body emits as vector; the effect itself is lost and reported.
        VectorWithoutEffect,
    }

    const ALL_EFFECT_KINDS: [EffectKind; 5] = [
        EffectKind::DropShadow,
        EffectKind::InnerShadow,
        EffectKind::Blur,
        EffectKind::BackgroundBlur,
        EffectKind::Program,
    ];

    fn expected_policy(kind: EffectKind) -> EffectPolicy {
        match kind {
            // Casts outside the silhouette and is a geometric filter Skia
            // evaluates from the path, so it needs bounds but no margin.
            EffectKind::DropShadow => EffectPolicy {
                widens_painted_bounds: true,
                claims_tile_bleed: false,
                blocks_blur_fusion: true,
                survives_isolation: true,
                pdf: PdfOutcome::Rasterize,
            },
            // SrcIn-clipped to the silhouette — never leaves the box.
            EffectKind::InnerShadow => EffectPolicy {
                widens_painted_bounds: false,
                claims_tile_bleed: false,
                blocks_blur_fusion: true,
                survives_isolation: true,
                pdf: PdfOutcome::Rasterize,
            },
            // Writes its 3σ tail outside the box AND samples the scratch.
            EffectKind::Blur => EffectPolicy {
                widens_painted_bounds: true,
                claims_tile_bleed: true,
                blocks_blur_fusion: false,
                survives_isolation: true,
                pdf: PdfOutcome::Rasterize,
            },
            // Draws only inside the silhouette, but READS the backdrop past it.
            EffectKind::BackgroundBlur => EffectPolicy {
                widens_painted_bounds: false,
                claims_tile_bleed: true,
                blocks_blur_fusion: true,
                // Reads the page behind the node, which an isolated snapshot
                // surface does not contain — such a variant is kept off the
                // snapshot path and painted inline instead.
                survives_isolation: false,
                pdf: PdfOutcome::VectorWithoutEffect,
            },
            // Inert until the program store lands (a later P3 task): it
            // reaches nowhere, claims nothing and paints nothing.
            // Paints its declared bleed past the box from a node-local image
            // of the subtree it bakes itself, so it reads no tile margin; a
            // live program cannot be frozen into an instance snapshot, and a
            // PDF carries it as a raster island.
            EffectKind::Program => EffectPolicy {
                widens_painted_bounds: true,
                claims_tile_bleed: false,
                blocks_blur_fusion: true,
                survives_isolation: false,
                pdf: PdfOutcome::Rasterize,
            },
        }
    }

    fn effect_of(kind: EffectKind, radius: f32) -> Effect {
        match kind {
            EffectKind::DropShadow => drop_shadow(0x000000FF, (0.0, 0.0), radius, 0.0),
            EffectKind::InnerShadow => inner_shadow(0x000000FF, (0.0, 0.0), radius, 0.0),
            EffectKind::Blur => layer_blur(radius),
            EffectKind::BackgroundBlur => background_blur(radius),
            EffectKind::Program => Effect {
                kind: EffectKind::Program,
                radius: 0.0,
                program: Some(crate::scene::paint_data::ProgramUse {
                    wire_id: 1,
                    knobs: Box::new([]),
                    bleed: 16.0,
                }),
                ..layer_blur(radius)
            },
        }
    }

    fn actual_policy(kind: EffectKind) -> EffectPolicy {
        let mut node = filled_rect(0.0, 0.0, 100.0, 100.0, 0xFFFFFFFF);
        node.effects = vec![effect_of(kind, 40.0)];

        if kind == EffectKind::Blur {
            // This matrix tests the image-filter policy. A solid leaf's
            // geometric mask has no sampling margin; its eligibility and
            // ancestor/backdrop boundaries have dedicated regression tests.
            use crate::scene::paint_data::GradientStop;
            node.fills[0].paint = PaintData::Linear {
                stops: vec![GradientStop {position: 0.0, rgba: 0xFFFFFFFF},
                    GradientStop {position: 1.0, rgba: 0xFF0000FF}],
                angle: 0.0, transform: None,
            };
        }

        let outset = painted_outset_per_side(&node);
        let mut pool = ShapesPool::new();
        pool.upsert(node.clone());
        let bleed = crate::render::engine::tile_bleed_bucket(
            &pool,
            &std::collections::HashSet::from([node.id]),
            1.0,
            &Modifiers::new(),
        );

        // Fusion is only ever offered to a leaf carrying ONE layer blur, so the
        // question is whether adding this kind alongside it forces the layered
        // route. The layer blur is the fusion SUBJECT, so it is not added twice
        // — stacked blurs decline fusion on their own, which would otherwise
        // report every kind as blocking.
        let mut fusable = filled_rect(0.0, 0.0, 100.0, 100.0, 0xFFFFFFFF);
        fusable.effects = if kind == EffectKind::Blur {
            vec![layer_blur(10.0)]
        } else {
            vec![layer_blur(10.0), effect_of(kind, 10.0)]
        };

        EffectPolicy {
            widens_painted_bounds: outset.iter().any(|side| *side > 0.0),
            claims_tile_bleed: bleed > 0,
            blocks_blur_fusion: fused_leaf_blur_sigma(&fusable, false).is_none(),
            survives_isolation: node
                .effects
                .iter()
                .all(crate::render::effects::bakes_into_snapshot),
            pdf: match crate::export::pdf::effect_disposition(&node) {
                crate::export::pdf::EffectDisposition::Plain => PdfOutcome::Vector,
                crate::export::pdf::EffectDisposition::Rasterize => PdfOutcome::Rasterize,
                crate::export::pdf::EffectDisposition::VectorWithoutEffect => {
                    PdfOutcome::VectorWithoutEffect
                }
            },
        }
    }

    #[test]
    fn every_effect_kind_answers_every_policy_question() {
        for kind in ALL_EFFECT_KINDS {
            assert_eq!(
                actual_policy(kind),
                expected_policy(kind),
                "policy drift for {kind:?}",
            );
        }
    }

    // ── EFFECT CONTEXT MATRIX ────────────────────────────────────────────────
    //
    // The same node must render in every context that paints one: an ordinary
    // tile, a variant snapshot (what every instance blits) and an offscreen
    // export. An effect whose body is reachable in one context but not another
    // is exactly how a frosted instance became an empty hole while its model,
    // bounds and inspector all stayed correct.

    const BODY: u32 = 0x3366CCFF;

    fn body_pixel_in_tile(node: &Shape) -> [u8; 4] {
        let mut pool = ShapesPool::new();
        pool.upsert(node.clone());
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        read_px(&mut surface, 50, 50)
    }

    fn body_pixel_in_snapshot(node: &Shape) -> [u8; 4] {
        let mut pool = ShapesPool::new();
        pool.upsert(node.clone());
        let mut surface = surfaces::raster_n32_premul((100, 100)).expect("snapshot surface");
        crate::render::paint::snapshot_variant(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &crate::render::EmptyImageProvider,
            node.id,
            node.x,
            node.y,
            1.0,
            None,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );
        read_px(&mut surface, 50, 50)
    }

    fn body_pixel_in_export(node: &Shape) -> [u8; 4] {
        let mut pool = ShapesPool::new();
        pool.upsert(node.clone());
        let mut surface = surfaces::raster_n32_premul((100, 100)).expect("export surface");
        crate::render::paint::paint_export_roots(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &crate::render::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            &[node.id],
            &skia_safe::Matrix::new_identity(),
            1.0,
            Color::TRANSPARENT,
        );
        read_px(&mut surface, 50, 50)
    }

    #[test]
    fn every_effect_kind_renders_its_body_in_every_context() {
        for kind in ALL_EFFECT_KINDS {
            let mut node = filled_rect(0.0, 0.0, 100.0, 100.0, BODY);
            node.effects = vec![effect_of(kind, 8.0)];
            for (context, pixel) in [
                ("tile", body_pixel_in_tile(&node)),
                ("snapshot", body_pixel_in_snapshot(&node)),
                ("export", body_pixel_in_export(&node)),
            ] {
                assert!(
                    pixel[3] > 200,
                    "{kind:?} rendered no body in the {context} context: {pixel:?}",
                );
                let want = [0x33, 0x66, 0xCC, 255];
                let drift = (0..4)
                    .map(|c| (pixel[c] as i16 - want[c] as i16).abs())
                    .max()
                    .unwrap_or(0);
                assert!(
                    drift <= 24,
                    "{kind:?} body colour in the {context} context: {pixel:?} vs {want:?}",
                );
            }
        }
    }
