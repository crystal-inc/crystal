//! Group-opacity layer decision: effective overlapping drawables in a subtree,
//! capped at 2 — the only distinction the D2 alpha-flatten needs (0/1 = fold
//! per-drawable, ≥2 = isolate the subtree into one layer).

use crate::scene::paint_data::BlendMode;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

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
/// alpha is wrong — Flutter #122266). Clip and drop/inner shadows do NOT push a
/// whole-scope layer here, so they are NOT treated as self-isolating — they recurse
/// (a layer-blur child also isolates, but we conservatively recurse it: at worst a
/// needless parent layer). So the only possible error is a NEEDLESS `save_layer`
/// (slow but correct), never an elided layer that was needed (the leak).
#[inline]
pub(super) fn effective_drawables(pool: &ShapesPool, id: u32) -> usize {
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
            effective_drawables(pool, child)
        };
        if count >= 2 {
            return 2;
        }
    }
    count
}
