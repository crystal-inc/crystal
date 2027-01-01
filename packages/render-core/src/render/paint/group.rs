//! Group-opacity layer decision: effective overlapping drawables in a subtree,
//! capped at 2; the only distinction the D2 alpha-flatten needs (0/1 = fold
//! per-drawable, ≥2 = isolate the subtree into one layer).

use crate::scene::paint_data::BlendMode;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapeSource;

/// Effective overlapping drawables in `id`'s subtree, capped at 2; the only
/// distinction the group-opacity alpha-layer decision needs: 0/1 means the parent's
/// `opacity` folds down per-drawable exactly (no layer), >= 2 means the subtree MUST
/// be isolated into one layer or overlapping children leak through each other.
/// Short-circuits the instant the count reaches 2.
///
/// Bias is ONE-DIRECTIONAL (it can only OVER-count, never under): a child that pushes
/// its OWN whole-scope composition layer (own `opacity < 1` or a real blend
/// (≠ `PassThrough`/`Normal`)) flattens to exactly ONE composite before the parent
/// sees it, so it counts as 1; everything else recurses to its ACTUAL count. A
/// `Kind::Text` node returns the cap (its kerned glyphs self-overlap, so per-glyph
/// alpha is wrong: Flutter #122266). An IMAGE or INSTANCE leaf counts its own
/// asset/snapshot as +1 (no cap: a lone image is exactly one drawable, unlike
/// text), since neither paints via fills/strokes and the plain fill/stroke count
/// would otherwise read 0 for a leaf that still paints real pixels. Clip and
/// drop/inner shadows do NOT push a whole-scope layer here, so they are NOT
/// treated as self-isolating. They recurse (a layer-blur child also isolates,
/// but we conservatively recurse it: at worst a needless parent layer). So the
/// only possible error is a NEEDLESS `save_layer` (slow but correct), never an
/// elided layer that was needed (the leak).
#[cfg(not(feature = "blood"))]
#[inline]
pub(super) fn effective_drawables(pool: &dyn ShapeSource, id: u32) -> usize {
    let Some(root) = pool.get(id) else { return 0 };
    if !root.visible {
        return 0;
    }
    let mut count = own_drawables(root);
    if count >= 2 {
        return 2;
    }

    // The common parent with drawable leaves needs no heap allocation.
    let mut parent = id;
    let mut children = pool.children_of(id).iter();
    let mut parents = Vec::new();
    let mut active = super::walk::ActivePath::default();
    loop {
        let Some(&child_id) = children.next() else {
            let Some((previous, siblings)) = parents.pop() else {
                return count;
            };
            active.leave(parent);
            parent = previous;
            children = siblings;
            continue;
        };
        let Some(child) = pool.get(child_id) else {
            continue;
        };
        if !child.visible {
            continue;
        }
        if child.opacity < 1.0
            || !matches!(child.blend_mode, BlendMode::PassThrough | BlendMode::Normal)
        {
            count += 1;
        } else {
            count += own_drawables(child);
            let descendants = pool.children_of(child_id);
            if count < 2 && !descendants.is_empty() {
                if active.is_empty() {
                    active.enter(id);
                }
                // A malformed cycle may force isolation but must never elide it.
                if !active.enter(child_id) {
                    return 2;
                }
                parents.push((parent, children));
                parent = child_id;
                children = descendants.iter();
            }
        }
        if count >= 2 {
            return 2;
        }
    }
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

#[cfg(not(feature = "blood"))]
fn own_drawables(s: &Shape) -> usize {
    if matches!(s.kind, Kind::Text) {
        return 2;
    }
    let mut count = s.fills.iter().filter(|f| f.visible).count()
        + s.strokes
            .iter()
            .filter(|st| st.visible && st.width > 0.0)
            .count();
    // IMAGE (C.5) / INSTANCE (C.7): both paint their OWN pixel content outside
    // fills/strokes; an image draws its decoded asset (or placeholder) UNDER
    // any fills, an instance draws its variant snapshot with no fills/strokes
    // at all (P0 audit fix: without this, a leaf with neither always counted
    // 0, so two overlapping images/instances under an opacity<1 group wrongly
    // elided the isolation layer; the exact D2/bug#5 leak, for a different
    // drawable kind). Count PRESENCE as +1 each, mirroring the `Kind::Text`
    // short-circuit above but WITHOUT its cap-to-2: a lone image/instance is
    // exactly ONE drawable, not an automatic isolation trigger.
    if s.image.is_some() {
        count += 1;
    }
    if s.instance_variant.is_some() {
        count += 1;
    }

    count
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodGroupNode {
    child_count: u64,
    fill_count: u64,
    stroke_count: u64,
    opacity: f32,
    visible: bool,
    has_blend: bool,
    is_text: bool,
    has_image: bool,
    has_instance: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_effective_drawables(context: u64, root: u32) -> u32;
}

#[cfg(feature = "blood")]
#[inline]
pub(super) fn effective_drawables(pool: &dyn ShapeSource, id: u32) -> usize {
    let context = (&pool as *const &dyn ShapeSource) as u64;
    // SAFETY: the live read-only source is borrowed by callbacks just during this call.
    crate::blood::checked(|| unsafe { crystal_paint_effective_drawables(context, id) }) as usize
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_group_node(
    context: u64,
    id: u32,
    result: *mut BloodGroupNode,
) -> bool {
    // SAFETY: context is a live shared trait-object reference borrowed for this call.
    let source = unsafe { &*(context as *const &dyn ShapeSource) };
    let Some(node) = source.get(id) else {
        return false;
    };
    // SAFETY: the Blood service passes an exclusive output for the ABI record.
    unsafe {
        result.write(BloodGroupNode {
            child_count: source.children_of(id).len() as u64,
            fill_count: node.fills.len() as u64,
            stroke_count: node.strokes.len() as u64,
            opacity: node.opacity,
            visible: node.visible,
            has_blend: !matches!(node.blend_mode, BlendMode::PassThrough | BlendMode::Normal),
            is_text: matches!(node.kind, Kind::Text),
            has_image: node.image.is_some(),
            has_instance: node.instance_variant.is_some(),
        });
    }
    true
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_group_child(context: u64, id: u32, index: u64) -> u32 {
    // SAFETY: context is a live shared trait-object reference and index is within the reported length.
    let source = unsafe { &*(context as *const &dyn ShapeSource) };
    source.children_of(id)[index as usize]
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_group_fill_visible(context: u64, id: u32, index: u64) -> bool {
    // SAFETY: context is a live shared trait-object reference and index is within the reported length.
    let source = unsafe { &*(context as *const &dyn ShapeSource) };
    source.get(id).expect("reported paint shape").fills[index as usize].visible
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_group_stroke(
    context: u64,
    id: u32,
    index: u64,
    width: *mut f32,
) -> bool {
    // SAFETY: context is a live shared trait-object reference and index is within the reported length.
    let source = unsafe { &*(context as *const &dyn ShapeSource) };
    let stroke = &source.get(id).expect("reported paint shape").strokes[index as usize];
    // SAFETY: the Blood service passes an exclusive scalar out-parameter.
    unsafe { width.write(stroke.width) };
    stroke.visible
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Fill, ImageFit, ImageRef, Paint};
    use crate::scene::shape::Shape;
    use crate::scene::shapes_pool::ShapesPool;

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
        Some(ImageRef {
            asset_id: 1,
            fit: ImageFit::Fill,
            ..Default::default()
        })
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
                &WithSubstitutedShape {
                    inner: &pool,
                    id: 1,
                    shape: &effective
                },
                1,
            ),
            2,
        );
    }

    // P0 AUDIT FIX #3: `effective_drawables` counted only fills/strokes, so an
    // image/instance leaf with NEITHER always contributed 0; a container with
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
        // child (no other drawable) is still a single-drawable subtree; the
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
            "a lone image child is still a single drawable: no needless layer"
        );
    }
    #[test]
    fn opacity_counts_drawables_in_deep_groups() {
        let mut pool = ShapesPool::new();
        for id in 1..=12_000 {
            pool.upsert(leaf(id, id - 1, Kind::Frame));
        }
        let mut bottom = leaf(12_001, 12_000, Kind::Rect);
        bottom.fills.push(fill(0xFF0000FF));
        pool.upsert(bottom);
        assert_eq!(effective_drawables(&pool, 1), 1);
    }
}
