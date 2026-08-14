//! Group-opacity layer decision: effective overlapping drawables in a subtree,
//! capped at 2 — the only distinction the D2 alpha-flatten needs (0/1 = fold
//! per-drawable, ≥2 = isolate the subtree into one layer).

use crate::scene::paint_data::BlendMode;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapeSource;

/// Recursion-depth cap for `effective_drawables_at` (P0 #13, defense-in-depth) —
/// same rationale and value as `walk::MAX_PAINT_DEPTH`: this recurses through
/// the real Rust call stack, so a parent-link cycle would stack-overflow-abort
/// here instead of hang. `apply_delta_v2`'s `would_create_parent_cycle` wire
/// guard is the primary defense; this mirrors the codebase's existing hop-cap
/// convention (10_000) so it should never actually trigger.
const MAX_DRAWABLES_DEPTH: usize = 10_000;

/// Effective overlapping drawables in `id`'s subtree, capped at 2 — the only
/// distinction the group-opacity alpha-layer decision needs: 0/1 means the parent's
/// `opacity` folds down per-drawable exactly (no layer), >= 2 means the subtree MUST
/// be isolated into one layer or overlapping children leak through each other.
/// Short-circuits the instant the count reaches 2.
///
/// Bias is ONE-DIRECTIONAL (it can only OVER-count, never under): a child that pushes
/// its OWN whole-scope composition layer — own `opacity < 1` or a real blend
/// (≠ `PassThrough`/`Normal`) — flattens to exactly ONE composite before the parent
/// sees it, so it counts as 1; everything else recurses to its ACTUAL count. A
/// `Kind::Text` node returns the cap (its kerned glyphs self-overlap, so per-glyph
/// alpha is wrong — Flutter #122266). An IMAGE or INSTANCE leaf counts its own
/// asset/snapshot as +1 (no cap — a lone image is exactly one drawable, unlike
/// text), since neither paints via fills/strokes and the plain fill/stroke count
/// would otherwise read 0 for a leaf that still paints real pixels. Clip and
/// drop/inner shadows do NOT push a whole-scope layer here, so they are NOT
/// treated as self-isolating — they recurse (a layer-blur child also isolates,
/// but we conservatively recurse it: at worst a needless parent layer). So the
/// only possible error is a NEEDLESS `save_layer` (slow but correct), never an
/// elided layer that was needed (the leak).
#[inline]
pub(super) fn effective_drawables(pool: &dyn ShapeSource, id: u32) -> usize {
    effective_drawables_at(pool, id, 0)
}

/// A `ShapeSource` that answers for one id with a caller-supplied shape and
/// delegates everything else.
///
/// An instance's appearance override replaces the collections of its resolved
/// variant root for the duration of one paint, which changes how many drawables
/// that root contributes. Expressing it as a source keeps the substitution in
/// the vocabulary the rest of the walk already speaks, instead of threading an
/// "and also, this node is different" parameter through the recursion.
pub(super) struct WithSubstitutedShape<'a> {
    pub inner: &'a dyn ShapeSource,
    pub id: u32,
    pub shape: &'a Shape,
}

impl ShapeSource for WithSubstitutedShape<'_> {
    fn get(&self, id: u32) -> Option<&Shape> {
        if id == self.id {
            Some(self.shape)
        } else {
            self.inner.get(id)
        }
    }

    fn children_of(&self, parent: u32) -> &[u32] {
        self.inner.children_of(parent)
    }

    fn text_version(&self, id: u32) -> u64 {
        self.inner.text_version(id)
    }
}

fn effective_drawables_at(pool: &dyn ShapeSource, id: u32, depth: usize) -> usize {
    // Defense-in-depth cycle guard (P0 #13) — see `MAX_DRAWABLES_DEPTH`.
    // Returning the cap (not 0) preserves the function's documented
    // one-directional bias: an unresolved depth can only force a needless
    // `save_layer`, never elide one that was needed.
    if depth >= MAX_DRAWABLES_DEPTH {
        return 2;
    }
    let Some(s) = pool.get(id) else {
        return 0;
    };
    if !s.visible {
        return 0;
    }
    if matches!(s.kind, Kind::Text) {
        return 2;
    }
    let mut count = s.fills.iter().filter(|f| f.visible).count()
        + s.strokes.iter().filter(|st| st.visible && st.width > 0.0).count();
    // IMAGE (C.5) / INSTANCE (C.7): both paint their OWN pixel content outside
    // fills/strokes — an image draws its decoded asset (or placeholder) UNDER
    // any fills, an instance draws its variant snapshot with no fills/strokes
    // at all (P0 audit fix: without this, a leaf with neither always counted
    // 0, so two overlapping images/instances under an opacity<1 group wrongly
    // elided the isolation layer — the exact D2/bug#5 leak, for a different
    // drawable kind). Count PRESENCE as +1 each, mirroring the `Kind::Text`
    // short-circuit above but WITHOUT its cap-to-2: a lone image/instance is
    // exactly ONE drawable, not an automatic isolation trigger.
    if s.image.is_some() {
        count += 1;
    }
    if s.instance_variant.is_some() {
        count += 1;
    }
    if count >= 2 {
        return 2;
    }
    for &child in pool.children_of(id) {
        let Some(c) = pool.get(child) else {
            continue;
        };
        if !c.visible {
            continue;
        }
        let self_isolating =
            c.opacity < 1.0 || !matches!(c.blend_mode, BlendMode::PassThrough | BlendMode::Normal);
        count += if self_isolating {
            1
        } else {
            effective_drawables_at(pool, child, depth + 1)
        };
        if count >= 2 {
            return 2;
        }
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Fill, ImageFit, ImageRef, Paint};
    use crate::scene::shapes_pool::ShapesPool;
    use crate::scene::shape::Shape;

    fn leaf(id: u32, parent: u32, kind: Kind) -> Shape {
        Shape {
            id,
            parent,
            kind,
            w: 10.0,
            h: 10.0,
            ..Shape::default()
        }
    }

    fn image_ref() -> Option<ImageRef> {
        Some(ImageRef { asset_id: 1, fit: ImageFit::Fill, ..Default::default() })
    }

    fn fill(rgba: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: Paint::Solid { rgba },
        }
    }

    #[test]
    fn a_substituted_root_shape_drives_the_drawable_count() {
        let mut pool = ShapesPool::new();
        let mut base = leaf(1, 0, Kind::Frame);
        base.fills = vec![fill(0xFF0000FF)];
        pool.upsert(base.clone());
        let mut effective = base;
        effective.fills.push(fill(0x00FF00FF));

        assert_eq!(effective_drawables(&pool, 1), 1);
        assert_eq!(
            effective_drawables(
                &WithSubstitutedShape { inner: &pool, id: 1, shape: &effective },
                1,
            ),
            2,
        );
    }

    // P0 AUDIT FIX #3: `effective_drawables` counted only fills/strokes, so an
    // image/instance leaf with NEITHER always contributed 0 — a container with
    // opacity < 1 holding two overlapping images (or instances) wrongly elided
    // its isolation layer, the exact leak class D2/bug#5 fixed for fills. This
    // pins the counting directly (no pixels needed): a container with two such
    // children must report the cap (2), matching a container with two filled
    // rects.

    #[test]
    fn a_lone_image_leaf_with_no_fills_or_strokes_counts_as_one_drawable() {
        let mut pool = ShapesPool::new();
        let mut img = leaf(1, 0, Kind::Image);
        img.image = image_ref();
        pool.upsert(img);
        assert_eq!(
            effective_drawables(&pool, 1),
            1,
            "an image leaf paints its asset/placeholder even with zero fills/strokes"
        );
    }

    #[test]
    fn a_lone_instance_leaf_counts_as_one_drawable() {
        let mut pool = ShapesPool::new();
        let mut inst = leaf(1, 0, Kind::Instance);
        inst.instance_variant = Some(42);
        pool.upsert(inst);
        assert_eq!(
            effective_drawables(&pool, 1),
            1,
            "an instance leaf paints its variant snapshot even with zero fills/strokes"
        );
    }

    #[test]
    fn two_overlapping_image_children_force_the_isolation_cap() {
        let mut pool = ShapesPool::new();
        let mut parent = leaf(1, 0, Kind::Frame);
        parent.opacity = 0.5;
        pool.upsert(parent);
        for child_id in [2u32, 3u32] {
            let mut img = leaf(child_id, 1, Kind::Image);
            img.image = image_ref();
            pool.upsert(img);
        }
        assert_eq!(
            effective_drawables(&pool, 1),
            2,
            "two overlapping image children must force the group isolation layer"
        );
    }

    #[test]
    fn two_overlapping_instance_children_force_the_isolation_cap() {
        let mut pool = ShapesPool::new();
        let mut parent = leaf(1, 0, Kind::Frame);
        parent.opacity = 0.5;
        pool.upsert(parent);
        for (child_id, variant) in [(2u32, 10u32), (3u32, 11u32)] {
            let mut inst = leaf(child_id, 1, Kind::Instance);
            inst.instance_variant = Some(variant);
            pool.upsert(inst);
        }
        assert_eq!(
            effective_drawables(&pool, 1),
            2,
            "two overlapping instance children must force the group isolation layer"
        );
    }

    #[test]
    fn a_single_image_child_still_elides_the_layer() {
        // Bias must stay ONE-DIRECTIONAL (over-count only): a single image
        // child (no other drawable) is still a single-drawable subtree — the
        // D2 single-drawable optimization must still apply.
        let mut pool = ShapesPool::new();
        let mut parent = leaf(1, 0, Kind::Frame);
        parent.opacity = 0.5;
        pool.upsert(parent);
        let mut img = leaf(2, 1, Kind::Image);
        img.image = image_ref();
        pool.upsert(img);
        assert_eq!(
            effective_drawables(&pool, 1),
            1,
            "a lone image child is still a single drawable — no needless layer"
        );
    }
}
