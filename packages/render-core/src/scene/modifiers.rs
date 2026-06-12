// Per-id transform overlays applied on top of the committed `ShapesPool`
// during a gesture (Penpot's `interactive_transform` model). v1 is
// translation-only — the renderer overlays a (tx, ty) on a shape's base (x, y)
// while a drag is in flight, then commits once on release.
//
// Kept as a standalone struct (NOT bolted onto `ShapesPool`) — consumers fold
// the overlay into the pool's matrix composition themselves (`world_aabb` /
// the paint walk take a per-id translation lookup). A 2D affine matrix can
// replace the (tx, ty) pair later; the public surface stays minimal (YAGNI).

use std::collections::HashMap;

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
