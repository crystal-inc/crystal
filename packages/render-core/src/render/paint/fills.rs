//! Fill dispatch: every visible fill in ARRAY order (per-fill blend, bottom to
//! top), geometry from the shared `silhouette`, plus the full-detail body bake
//! helper for the effect-leaf snapshot cache.

use skia_safe::{Canvas, Matrix};

use crate::render::geometry::{body_is_stroke_only, silhouette_lod};
use crate::render::images::{draw_image_fill, ImageDraw, ImageProvider};
use crate::render::paints::{apply_user_blend, skia_paint};
use crate::render::programs::{ProgramFillUse, ProgramProvider};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::Shape;

/// Where a program fill gets its shader: the frame's provider, plus the node's
/// local → world matrix (the pointer is mapped through its inverse) and the
/// world → device factor of the surface being drawn (`pixelScale` is that
/// times the matrix's scale: the raster density the fill lands at).
#[derive(Clone, Copy)]
pub(super) struct ProgramScope<'a> {
    pub(super) provider: &'a dyn ProgramProvider,
    pub(super) world: &'a Matrix,
    pub(super) factor: f32,
}

/// Draw every VISIBLE fill of one shape into `canvas` (whose matrix already
/// carries the tile transform AND the shape's world matrix) in LOCAL space.
///
/// ORDER: fills paint in array order, bottom-to-top, each with its own blend
/// mode. Never group by blend mode, because that would reorder combinations
/// such as `[multiply, normal]` and change the composite.
///
/// GEOMETRY: one `silhouette` path per shape (geometry.rs — the single LOCAL
/// outline source: the shared corner budget, squircle, ellipse, bezier), shared by
/// all its fills. Built fresh per shape per tile — threading the mutable
/// `SilhouetteCache` through the walk is deferred perf work (C.8), noted
/// there. Kinds without fillable data (a line without points) yield no path
/// and skip naturally.
///
/// STROKE-ONLY KINDS (B.5): fills are SUPPRESSED on line/arrow — TS parity
/// (LineShape/ArrowShape draw strokes only); their silhouette is an OPEN
/// polyline, and a fill paint would have Skia implicitly close + fill the
/// contour and paint an unintended enclosed region.
///
/// KNOWN SCOPE EDGE (owned by the `path` kind's parity pass): `skia_paint`
/// resolves gradient geometry against `eff.w`/`eff.h`. For line/arrow that IS
/// the contract (B.5 decision — the engine transform box); for the `path` kind the
/// silhouette's bounds may not equal the box — decided when path painting
/// gets its parity pass.
///
/// OPACITY CHAIN: `skia_paint` folds `color alpha × fill.opacity` into the
/// paint (solid: into the color; gradient: as the paint's shader-multiplying
/// alpha); the accumulated node opacity multiplies ON TOP via
/// `alpha_f × world_opacity` — replicating the pre-B.3 chain
/// `color.a × fill.opacity × world_opacity` for solids and extending it to
/// gradients.
#[inline]
#[allow(clippy::too_many_arguments)]
pub(super) fn draw_shape_fills(
    canvas: &Canvas,
    s: &Shape,
    images: &dyn ImageProvider,
    eff: &EffectiveLocal,
    world_opacity: f32,
    flatten_gradients: bool,
    anti_alias: bool,
    path_simplify_area: f32,
    // LEAF-SOLID LAYER-BLUR FUSION (see the walk's gate): for a leaf whose
    // only drawable is one normal solid fill (no strokes, no shadows), a layer
    // blur equals a blur of silhouette coverage times its constant color
    // (blur(c·α) = c·blur(α)). It rides the fill paint instead of opening a
    // per-shape save_layer; the effect helper chooses the mask filter while
    // Skia can represent its sigma and an image filter for wider blurs.
    body_fused_blur_sigma: Option<f32>,
    programs: ProgramScope,
) {
    if body_is_stroke_only(&s.kind) {
        return; // stroke-only kinds — see the doc note above
    }
    if !s.fills.iter().any(|f| f.visible) {
        return; // cheap skip before building the silhouette
    }
    // GEOMETRY LOD (8c.3): the FILL silhouette is the one consumer of path
    // simplification — `silhouette_lod` drops sub-threshold path vertices (0.0 =
    // full path for every non-path kind and at normal zoom). Strokes/clips/shadows
    // keep the exact contour (they call the full `silhouette`).
    let Some(path) = silhouette_lod(s, eff, path_simplify_area) else {
        return;
    };
    for fill in s.fills.iter().filter(|f| f.visible) {
        if let crate::scene::paint_data::Paint::Image { image } = &fill.paint {
            draw_image_fill(
                canvas,
                ImageDraw {
                    detail: Some(images),
                    eff,
                    image: images.image(image.asset_id),
                    image_ref: image,
                    smoothing: s.corner_smoothing,
                    opacity: fill.opacity * world_opacity,
                },
                &path,
                fill.blend_mode,
            );
            crate::metrics::with_paint(|p| p.image_draws = p.image_draws.saturating_add(1));
            continue;
        }
        if let crate::scene::paint_data::Paint::Program { wire_id, knobs } = &fill.paint {
            // PROGRAM FILL: the node-local shader the program store builds, in
            // this fill's stack slot. Anything that keeps it from drawing — no
            // definition yet, a compile failure, a knob count that does not
            // match — draws nothing here; the fills below still show.
            let shader = programs.provider.fill_shader(
                &ProgramFillUse {
                    node_id: s.id,
                    wire_id: *wire_id,
                    knobs,
                    size: [eff.w, eff.h],
                    world: programs.world,
                    factor: programs.factor,
                },
                canvas,
            );
            if let Some(shader) = shader {
                let mut paint = skia_safe::Paint::default();
                paint.set_anti_alias(anti_alias);
                paint.set_shader(shader);
                paint.set_alpha_f(fill.opacity.clamp(0.0, 1.0) * world_opacity);
                apply_user_blend(&mut paint, fill.blend_mode);
                canvas.draw_path(&path, &paint);
            }
            continue;
        }
        let mut paint = fill_paint(fill, eff, world_opacity, flatten_gradients, anti_alias);
        if let Some(sigma) = body_fused_blur_sigma {
            crate::render::effects::apply_solid_blur(canvas, &mut paint, sigma);
            // The fused blur IS a live filter evaluation — keep the
            // re-filter volume metric (`effect_rebakes`) meaningful across the
            // layered and fused routes.
            crate::metrics::bump_effect_rebakes(1);
        }
        canvas.draw_path(&path, &paint);
        // PAINT BREAKDOWN: a flattened gradient paints as a solid (its first stop),
        // so it costs like a solid — attribute it as solid when `flatten_gradients`.
        let is_gradient = !flatten_gradients
            && matches!(
                fill.paint,
                crate::scene::paint_data::Paint::Linear { .. }
                    | crate::scene::paint_data::Paint::Radial { .. }
                    | crate::scene::paint_data::Paint::Angular { .. }
                    | crate::scene::paint_data::Paint::Diamond { .. }
            );
        crate::metrics::with_paint(|p| {
            if is_gradient {
                p.gradient_fills = p.gradient_fills.saturating_add(1);
            } else {
                p.solid_fills = p.solid_fills.saturating_add(1);
            }
        });
    }
}

pub(super) fn fill_paint(
    fill: &crate::scene::paint_data::Fill,
    eff: &EffectiveLocal,
    world_opacity: f32,
    flatten_gradients: bool,
    anti_alias: bool,
) -> skia_safe::Paint {
    let mut paint = skia_paint(
        &fill.paint,
        fill.opacity,
        eff.w,
        eff.h,
        flatten_gradients,
        anti_alias,
    );
    apply_user_blend(&mut paint, fill.blend_mode);
    paint.set_alpha_f(paint.alpha_f() * world_opacity);
    paint
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::blend::{linear_burn_ref, premul, premul_bytes, quantize8};
    use crate::scene::paint_data::{BlendMode, Fill, Paint as PaintData};
    use crate::scene::shape::Kind;
    use skia_safe::{surfaces, AlphaType, Color4f, ColorType, ImageInfo, Paint, Rect, Surface};

    const W: i32 = 8;

    /// A `w×h` solid-fill rect at local (0,0) with the given blend mode.
    fn linear_burn_rect(rgba: u32) -> Shape {
        Shape {
            id: 1,
            kind: Kind::Rect,
            x: 0.0,
            y: 0.0,
            w: W as f32,
            h: W as f32,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::LinearBurn,
                opacity: 1.0,
                paint: PaintData::Solid { rgba },
            }],
            ..Shape::default()
        }
    }

    /// Pack a STRAIGHT unpremultiplied [0,1] RGBA into `0xRRGGBBAA`.
    fn pack(c: [f32; 4]) -> u32 {
        let b = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u32;
        (b(c[0]) << 24) | (b(c[1]) << 16) | (b(c[2]) << 8) | b(c[3])
    }

    /// Read one PREMULTIPLIED RGBA pixel (see blend.rs's note — premul→premul
    /// keeps the tolerance tight at low alpha).
    fn read_premul(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Premul, None);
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

    fn assert_close(got: [u8; 4], want: [u8; 4], ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= 2,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    /// Draw an OPAQUE `dst` backdrop, then a linear-burn `src` FILL over it
    /// through the real fill pass, and compare the center pixel to the shared
    /// separable-composite reference (`render::blend`).
    fn check_fill_case(name: &str, src_u: [f32; 4], dst_u: [f32; 4]) {
        let mut surface = surfaces::raster_n32_premul((W, W)).expect("raster surface");
        let rect = Rect::from_wh(W as f32, W as f32);
        let mut bg = Paint::default();
        bg.set_anti_alias(false);
        bg.set_color4f(Color4f::new(dst_u[0], dst_u[1], dst_u[2], dst_u[3]), None);
        surface.canvas().draw_rect(rect, &bg);

        let shape = linear_burn_rect(pack(src_u));
        let eff = EffectiveLocal::from_shape(&shape);
        // world_opacity 1, no LOD flatten, AA off (clean center pixel), no
        // path-simplify, no fused fill blur.
        draw_shape_fills(
            surface.canvas(),
            &shape,
            &crate::render::images::EmptyImageProvider,
            &eff,
            1.0,
            false,
            false,
            0.0,
            None,
            ProgramScope {
                provider: &crate::render::programs::NoPrograms,
                world: &Matrix::new_identity(),
                factor: 1.0,
            },
        );

        // The blender reads dst from the 8-bit framebuffer → quantize it.
        let want = premul_bytes(linear_burn_ref(premul(src_u), quantize8(premul(dst_u))));
        let got = read_premul(&mut surface, W / 2, W / 2);
        assert_close(got, want, name);
    }

    #[test]
    fn fill_linear_burn_composites_through_the_fill_pass() {
        // (1) SIGNATURE: mid-grey fill over mid-grey backdrop → pure black
        //     (0.5 + 0.5 − 1 = 0 per channel). Proves the fill pass routes the
        //     blend through `apply_user_blend` → the custom blender.
        check_fill_case(
            "mid-grey-over-mid-grey-black",
            [0.5, 0.5, 0.5, 1.0],
            [0.5, 0.5, 0.5, 1.0],
        );

        // (2) opaque-over-opaque with a channel that clamps to 0 (G) and one
        //     that survives (B): the per-channel `max(0, a + b − 1)` darkening.
        check_fill_case(
            "opaque-over-opaque",
            [0.5, 0.5, 0.9, 1.0],
            [0.75, 0.5, 0.25, 1.0],
        );
    }
}
