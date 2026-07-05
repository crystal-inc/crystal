//! Fill dispatch: every visible fill in ARRAY order (per-fill blend, bottom to
//! top), geometry from the shared `silhouette`, plus the full-detail body bake
//! helper for the effect-leaf snapshot cache.

use skia_safe::Canvas;

use crate::render::geometry::silhouette_lod;
use crate::render::paints::{skia_blend, skia_paint};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::{Kind, Shape};

/// Draw every VISIBLE fill of one shape into `canvas` (whose matrix already
/// carries the tile transform AND the shape's world matrix) in LOCAL space.
///
/// ORDER (parity matrix §2 "kolejność" — anti-regression vs PixiJS): fills
/// paint in ARRAY order, bottom-to-top, each with ITS OWN blend mode. Never
/// grouped by blend mode — PixiJS batches same-blend fills together (a known
/// gap), which reorders e.g. `[multiply, normal]` and changes the composite.
///
/// GEOMETRY: one `silhouette` path per shape (geometry.rs — the single LOCAL
/// outline source: per-edge corner clamp, squircle, ellipse, bezier), shared by
/// all its fills. Built fresh per shape per tile — threading the mutable
/// `SilhouetteCache` through the walk is deferred perf work (C.8), noted
/// there. Kinds without fillable data (a line without points) yield no path
/// and skip naturally.
///
/// STROKE-ONLY KINDS (B.5): fills are SUPPRESSED on line/arrow — TS parity
/// (LineShape/ArrowShape draw strokes only); their silhouette is an OPEN
/// polyline, and a fill paint would have Skia implicitly close + fill the
/// contour, painting a region PixiJS never painted.
///
/// KNOWN SCOPE EDGE (owned by the `path` kind's parity pass): `skia_paint`
/// resolves gradient geometry against `eff.w`/`eff.h`. For line/arrow that IS
/// the contract (B.5 decision — the engine transform box, the same box TS's
/// BaseShape gradient strokes resolve against); for the `path` kind the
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
    eff: &EffectiveLocal,
    world_opacity: f32,
    flatten_gradients: bool,
    anti_alias: bool,
    path_simplify_area: f32,
    // LEAF-SOLID LAYER-BLUR FUSION (see the walk's gate): for a leaf whose
    // fills are ALL solid (no strokes, no shadows), a layer blur equals a
    // MASK blur of the silhouette times the constant color — mathematically
    // EXACT by linearity (blur(c·α) = c·blur(α)) — so the blur rides the fill
    // paint as a mask filter instead of a per-shape save_layer offscreen (the
    // measured ~250 ms per-layer floor on dense fields), and the rect family
    // hits Ganesh's analytic nine-patch exactly like the shadows.
    body_mask_blur_sigma: Option<f32>,
) {
    if matches!(s.kind, Kind::Line | Kind::Arrow) {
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
        let mut paint =
            skia_paint(&fill.paint, fill.opacity, eff.w, eff.h, flatten_gradients, anti_alias);
        paint.set_blend_mode(skia_blend(fill.blend_mode));
        paint.set_alpha_f(paint.alpha_f() * world_opacity);
        if let Some(sigma) = body_mask_blur_sigma {
            paint.set_mask_filter(skia_safe::MaskFilter::blur(
                skia_safe::BlurStyle::Normal,
                sigma,
                None,
            ));
            // The fused mask blur IS a live filter evaluation — keep the
            // re-filter volume metric (`effect_rebakes`) meaningful across the
            // layered and fused routes.
            crate::metrics::bump_effect_rebakes(1);
        }
        canvas.draw_path(&path, &paint);
        // PAINT BREAKDOWN: a flattened gradient paints as a solid (its first stop),
        // so it costs like a solid — attribute it as solid when `flatten_gradients`.
        let is_gradient = !flatten_gradients
            && !matches!(fill.paint, crate::scene::paint_data::Paint::Solid { .. });
        crate::metrics::with_paint(|p| {
            if is_gradient {
                p.gradient_fills = p.gradient_fills.saturating_add(1);
            } else {
                p.solid_fills = p.solid_fills.saturating_add(1);
            }
        });
    }
}

