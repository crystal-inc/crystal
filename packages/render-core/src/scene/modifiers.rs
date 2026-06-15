// Per-id transform overlays applied on top of the committed `ShapesPool`
// during a gesture (Penpot's `interactive_transform` model). Three orthogonal
// overlays, all keyed by shape id:
//
//   * translation (`set_modifier`)  — drag: adds (tx, ty) to the effective x/y.
//   * box (`set_box`)               — resize/rotate/scale: REPLACES the base
//                                     x/y/w/h/rotation wholesale.
//   * corner (`set_corner`)         — corner-radius gesture: REPLACES the
//                                     per-corner radii.
//
// COMPOSITION ORDER (pinned by tests): box wins over the base shape, then the
// translation adds ON TOP of the box's x/y. Consumers read the merged result
// through `effective_local(shape)` — the paint walk and the tile indexer both
// fold it into the same local-matrix formula, so the two stay twins.
//
// Kept as a standalone struct (NOT bolted onto `ShapesPool`) — consumers fold
// the overlay into the pool's matrix composition themselves.

use std::collections::{HashMap, HashSet};

use super::shape::Shape;

/// A shape's gesture-effective LOCAL values: the base shape with any box /
/// corner / translation overlay folded in. Geometry consumers (local matrix,
/// body rect, rrect radii) read these instead of the raw `Shape` fields.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EffectiveLocal {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    /// Corner order `[tl, tr, br, bl]` (engine model).
    pub corner_radius: [f32; 4],
}

impl EffectiveLocal {
    /// The base values straight off the shape (no overlays).
    pub fn from_shape(s: &Shape) -> Self {
        Self {
            x: s.x,
            y: s.y,
            w: s.w,
            h: s.h,
            rotation: s.rotation,
            corner_radius: s.corner_radius,
        }
    }
}

/// Full-box override: replaces x/y/w/h/rotation while a resize / rotate /
/// scale gesture is in flight.
#[derive(Clone, Copy)]
struct BoxOverride {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
}

/// Gesture overlays keyed by shape id. All maps empty == no active gesture.
#[derive(Default)]
pub struct Modifiers {
    translations: HashMap<u32, (f32, f32)>,
    boxes: HashMap<u32, BoxOverride>,
    corners: HashMap<u32, [f32; 4]>,
}

impl Modifiers {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record a translation overlay for `id`. Last-write-wins.
    pub fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) {
        self.translations.insert(id, (tx, ty));
    }

    /// Record a full-box override for `id` (resize / rotate / scale gesture).
    /// Replaces the shape's x/y/w/h/rotation in `effective_local`; an active
    /// translation overlay still adds on top. Last-write-wins.
    pub fn set_box(&mut self, id: u32, x: f32, y: f32, w: f32, h: f32, rotation: f32) {
        self.boxes.insert(id, BoxOverride { x, y, w, h, rotation });
    }

    /// Record a corner-radius override for `id` (`[tl, tr, br, bl]`).
    /// Last-write-wins.
    pub fn set_corner(&mut self, id: u32, radii: [f32; 4]) {
        self.corners.insert(id, radii);
    }

    /// The raw translation overlay for `id`, `(0, 0)` when none.
    fn translation(&self, id: u32) -> (f32, f32) {
        self.translations.get(&id).copied().unwrap_or((0.0, 0.0))
    }

    /// The shape's gesture-effective local values: base shape, with the box
    /// override replacing x/y/w/h/rotation and the corner override replacing
    /// the radii when set, then the translation added onto x/y (box first,
    /// translation on top — the pinned composition order).
    pub fn effective_local(&self, shape: &Shape) -> EffectiveLocal {
        let mut eff = EffectiveLocal::from_shape(shape);
        if let Some(b) = self.boxes.get(&shape.id) {
            eff.x = b.x;
            eff.y = b.y;
            eff.w = b.w;
            eff.h = b.h;
            eff.rotation = b.rotation;
        }
        if let Some(&radii) = self.corners.get(&shape.id) {
            eff.corner_radius = radii;
        }
        let (tx, ty) = self.translation(shape.id);
        eff.x += tx;
        eff.y += ty;
        eff
    }

    /// Whether any overlay is active. NOTE: the paint walk does NOT branch on
    /// this — empty-map HashMap lookups are branch-cheap and dirty-tile paints
    /// are Skia-dominated, so a fast path would be premature (review verdict).
    pub fn is_empty(&self) -> bool {
        self.translations.is_empty() && self.boxes.is_empty() && self.corners.is_empty()
    }

    /// The active full-box override's `(w, h)` for `id`, `None` when no resize /
    /// scale / rotate box is in flight on it. The text-layout pre-pass reads this
    /// to re-wrap a text node to its LIVE resize width each frame (the box isn't
    /// folded into the committed `Shape`, so the layout would otherwise wrap to the
    /// stale committed width until commit). Width-only here — geometry consumers
    /// that need x/y/rotation use `effective_local`.
    pub fn box_dims(&self, id: u32) -> Option<(f32, f32)> {
        self.boxes.get(&id).map(|b| (b.w, b.h))
    }

    /// Whether shape `id` has ANY active overlay (translation, box, or corner).
    /// The effect-leaf snapshot cache (8d.1) reads this to fall back to the live
    /// path for a gesturing leaf — a per-frame geometry change with no content
    /// version to key the snapshot on (it would re-bake every frame).
    pub fn has_overlay(&self, id: u32) -> bool {
        self.translations.contains_key(&id)
            || self.boxes.contains_key(&id)
            || self.corners.contains_key(&id)
    }

    /// Return the ids that had overlays of ANY kind (the dirty ids the
    /// renderer must re-sync tiles for) AND clear all overlays. An id with
    /// several overlay kinds appears once. A second `clean()` returns an
    /// empty Vec. Order is unspecified.
    pub fn clean(&mut self) -> Vec<u32> {
        let ids: HashSet<u32> = self
            .translations
            .keys()
            .chain(self.boxes.keys())
            .chain(self.corners.keys())
            .copied()
            .collect();
        self.translations.clear();
        self.boxes.clear();
        self.corners.clear();
        ids.into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::Shape;

    fn base_shape(id: u32) -> Shape {
        Shape {
            id,
            x: 10.0,
            y: 20.0,
            w: 50.0,
            h: 60.0,
            rotation: 5.0,
            corner_radius: [1.0, 2.0, 3.0, 4.0],
            ..Shape::default()
        }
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
    fn effective_local_defaults_to_shape_values() {
        let mods = Modifiers::new();
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!(
            (eff.x, eff.y, eff.w, eff.h, eff.rotation),
            (10.0, 20.0, 50.0, 60.0, 5.0)
        );
        assert_eq!(eff.corner_radius, [1.0, 2.0, 3.0, 4.0]);
    }

    #[test]
    fn set_box_overrides_geometry_and_rotation() {
        let mut mods = Modifiers::new();
        mods.set_box(7, 100.0, 110.0, 200.0, 220.0, 45.0);
        assert!(!mods.is_empty());
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!(
            (eff.x, eff.y, eff.w, eff.h, eff.rotation),
            (100.0, 110.0, 200.0, 220.0, 45.0)
        );
        // Corner radius stays the shape's own (no corner override set).
        assert_eq!(eff.corner_radius, [1.0, 2.0, 3.0, 4.0]);
        // Another id is untouched.
        let other = mods.effective_local(&base_shape(8));
        assert_eq!((other.x, other.w, other.rotation), (10.0, 50.0, 5.0));
    }

    #[test]
    fn set_corner_overrides_radii_only() {
        let mut mods = Modifiers::new();
        mods.set_corner(7, [9.0, 9.0, 9.0, 9.0]);
        assert!(!mods.is_empty());
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!(eff.corner_radius, [9.0; 4]);
        // Geometry stays the shape's own.
        assert_eq!((eff.x, eff.y, eff.w, eff.h, eff.rotation), (10.0, 20.0, 50.0, 60.0, 5.0));
    }

    #[test]
    fn translation_composes_on_top_of_box_override() {
        // Composition order is pinned: box REPLACES the base x/y, then the
        // translation ADDS on top — not the other way around.
        let mut mods = Modifiers::new();
        mods.set_box(7, 100.0, 110.0, 200.0, 220.0, 0.0);
        mods.set_modifier(7, 5.0, -5.0);
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!((eff.x, eff.y), (105.0, 105.0));
        assert_eq!((eff.w, eff.h), (200.0, 220.0));
    }

    #[test]
    fn translation_alone_still_shifts_base_xy() {
        let mut mods = Modifiers::new();
        mods.set_modifier(7, 3.0, 4.0);
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!((eff.x, eff.y), (13.0, 24.0));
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

    #[test]
    fn clean_covers_box_and_corner_ids_deduplicated() {
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 1.0, 1.0);
        mods.set_box(2, 0.0, 0.0, 10.0, 10.0, 0.0);
        mods.set_corner(3, [4.0; 4]);
        // Id 2 also gets a translation — must appear ONCE in the cleaned set.
        mods.set_modifier(2, 5.0, 5.0);
        let mut cleaned = mods.clean();
        cleaned.sort_unstable();
        assert_eq!(cleaned, vec![1, 2, 3]);
        assert!(mods.is_empty());
        // All three overlays are gone.
        let eff = mods.effective_local(&base_shape(2));
        assert_eq!((eff.x, eff.w), (10.0, 50.0));
    }
}
