// Per-id transform overlays applied on top of the committed `ShapesPool`
// during a gesture (Penpot's `interactive_transform` model). v1 is
// translation-only — the renderer overlays a (tx, ty) on a shape's base (x, y)
// while a drag is in flight, then commits once on release.
//
// Kept as a standalone struct (NOT bolted onto `ShapesPool`) that borrows the
// pool only when it needs base coordinates. A 2D affine matrix can replace the
// (tx, ty) pair later; the public surface stays minimal for now (YAGNI).

use std::collections::HashMap;

use super::shapes_pool::ShapesPool;

/// Translation overlays keyed by shape id. Empty == no active gesture.
#[derive(Default)]
pub struct Modifiers {
    translations: HashMap<u32, (f32, f32)>,
}

impl Modifiers {
    pub fn new() -> Self {
        Self {
            translations: HashMap::new(),
        }
    }

    /// Record a translation overlay for `id`. Last-write-wins.
    pub fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) {
        self.translations.insert(id, (tx, ty));
    }

    /// The raw translation overlay for `id`, `(0, 0)` when none. Used by the
    /// paint walk, which accumulates a dragged ancestor's translation onto its
    /// descendants itself.
    pub fn translation(&self, id: u32) -> (f32, f32) {
        self.translations.get(&id).copied().unwrap_or((0.0, 0.0))
    }

    /// Whether any overlay is active (fast path: an empty gesture costs the
    /// paint walk nothing).
    pub fn is_empty(&self) -> bool {
        self.translations.is_empty()
    }

    /// The shape's effective WORLD top-left: its world `(x, y)` (local offsets
    /// accumulated through ancestors — `ShapesPool::world_xy`) plus this id's
    /// own overlay translation. `None` when the id isn't in the pool. v1
    /// composes translation only — no rotation/scale. NOTE: ancestor overlays
    /// are NOT folded in here; the caller indexes/draws the dragged ancestor
    /// itself, and the paint walk inherits translations down the subtree.
    pub fn effective_xy(&self, pool: &ShapesPool, id: u32) -> Option<(f32, f32)> {
        let (wx, wy) = pool.world_xy(id)?;
        let (tx, ty) = self.translation(id);
        Some((wx + tx, wy + ty))
    }

    /// Return the ids that had overlays (the dirty ids the renderer must
    /// re-sync tiles for) AND clear the overlay. A second `clean()` returns an
    /// empty Vec. Order is unspecified.
    pub fn clean(&mut self) -> Vec<u32> {
        let ids: Vec<u32> = self.translations.keys().copied().collect();
        self.translations.clear();
        ids
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};

    fn rect(id: u32, x: f32, y: f32) -> Shape {
        Shape {
            id,
            parent: 0,
            kind: Kind::Rect,
            x,
            y,
            w: 10.0,
            h: 10.0,
            rotation: 0.0,
            opacity: 1.0,
            visible: true,
            clip_content: false,
            fill_rgba: 0,
            corner_radius: [0.0; 4],
        }
    }

    #[test]
    fn effective_xy_reflects_base_plus_translation() {
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 100.0, 50.0));
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 5.0, -3.0);
        assert_eq!(mods.effective_xy(&pool, 1), Some((105.0, 47.0)));
    }

    #[test]
    fn effective_xy_without_modifier_is_base() {
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 100.0, 50.0));
        let mods = Modifiers::new();
        assert_eq!(mods.effective_xy(&pool, 1), Some((100.0, 50.0)));
    }

    #[test]
    fn effective_xy_accumulates_ancestor_offsets() {
        // Child local (10, 5) under a parent at (40, 40) → world (50, 45);
        // the child's own overlay then shifts on top of the WORLD position.
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 40.0, 40.0));
        let mut child = rect(2, 10.0, 5.0);
        child.parent = 1;
        pool.upsert(child);
        let mut mods = Modifiers::new();
        mods.set_modifier(2, 3.0, -2.0);
        assert_eq!(mods.effective_xy(&pool, 2), Some((53.0, 43.0)));
    }

    #[test]
    fn translation_defaults_to_zero() {
        let mut mods = Modifiers::new();
        assert_eq!(mods.translation(7), (0.0, 0.0));
        assert!(mods.is_empty());
        mods.set_modifier(7, 1.5, 2.5);
        assert_eq!(mods.translation(7), (1.5, 2.5));
        assert!(!mods.is_empty());
    }

    #[test]
    fn effective_xy_unknown_id_is_none() {
        let pool = ShapesPool::new();
        let mut mods = Modifiers::new();
        mods.set_modifier(99, 5.0, 5.0);
        assert_eq!(mods.effective_xy(&pool, 99), None);
    }

    #[test]
    fn clean_returns_modified_ids_then_clears() {
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 1.0, 1.0);
        let mut cleaned = mods.clean();
        cleaned.sort_unstable();
        assert_eq!(cleaned, vec![1]);
        // Second clean is empty — the overlay was cleared.
        assert!(mods.clean().is_empty());
    }

    #[test]
    fn clean_returns_all_modified_ids() {
        let mut mods = Modifiers::new();
        mods.set_modifier(2, 1.0, 1.0);
        mods.set_modifier(7, 2.0, 2.0);
        let mut cleaned = mods.clean();
        cleaned.sort_unstable();
        assert_eq!(cleaned, vec![2, 7]);
    }
}
