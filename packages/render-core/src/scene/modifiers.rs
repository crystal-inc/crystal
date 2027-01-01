// Per-id transform overlays applied on top of the committed `ShapesPool`
// during a gesture. Three orthogonal
// overlays, all keyed by shape id:
//
//   * translation (`set_modifier`) (drag): adds (tx, ty) to the effective x/y.
//   * box (`set_box`) (resize/rotate/scale): REPLACES the base
//                                     x/y/w/h/rotation/skew/flip wholesale.
//   * corner (`set_corner`) (corner-radius gesture): REPLACES the
//                                     per-corner radii.
//
// COMPOSITION ORDER (pinned by tests): box wins over the base shape, then the
// translation adds ON TOP of the box's x/y. Consumers read the merged result
// through `effective_local(shape)`: the paint walk and the tile indexer both
// fold it into the same local-matrix formula, so the two stay twins.
//
// Kept as a standalone struct (NOT bolted onto `ShapesPool`): consumers fold
// the overlay into the pool's matrix composition themselves.

use std::collections::{HashMap, HashSet};

use super::shape::Shape;

/// A shape's gesture-effective LOCAL values: the base shape with any box /
/// corner / translation overlay folded in. Geometry consumers (local matrix,
/// body rect, rrect radii) read these instead of the raw `Shape` fields.
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "blood", repr(C))]
pub struct EffectiveLocal {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    /// Skew in degrees (see `Shape::skew`). A box override CARRIES it: resizing
    /// a multi-selection stretches every member along the selection box's axes,
    /// which turns a member sitting at an angle into a parallelogram, so the
    /// live preview has to shear exactly as the committed result will.
    pub skew: f32,
    /// Reflection across the vertical axis (see `Shape::flip_horizontal`). A box
    /// override CARRIES it too: dragging a handle past its anchor mirrors the
    /// selection, and a preview without this bit would show the collapse but not
    /// the reflection, which would then appear only on release.
    pub flip_horizontal: bool,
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
            skew: s.skew,
            flip_horizontal: s.flip_horizontal,
            corner_radius: s.corner_radius,
        }
    }
}

/// Full-box override: replaces the whole local box, x/y/w/h/rotation/skew and
/// the mirror bit, while a resize / rotate / scale gesture is in flight.
#[derive(Clone, Copy, PartialEq)]
#[cfg_attr(feature = "blood", repr(C))]
struct BoxOverride {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    skew: f32,
    flip_horizontal: bool,
}

/// Maximum world-unit MAGNITUDE a box-override's `w`/`h` may carry (P0 #14).
/// `set_box` is the layer directly behind the raw FFI entry point
/// (`set_modifier_box`) with no upstream validation; a corrupted/fuzzed
/// gesture value (the audit's worked example: ~1e9 world units) becomes a
/// `TileRange` the tile indexer must fully iterate: `update_subtree_tiles`
/// derives a shape's tiles via `world_to_tiles` at `CANONICAL_INDEX_FACTOR`
/// (1.0), where world span == device span, so a 1e9 box covers
/// ~(1e9 / TILE_SIZE)² ≈ 4e12 tiles (each a `HashMap`/`HashSet` insert, not a
/// scalar op) wedging the render thread indefinitely (confirmed in a
/// render-core audit).
///
/// CLAMPED, not rejected: a real resize/rotate/scale gesture never approaches
/// this span, and a box legitimately this large would land almost entirely
/// outside `visible ∪ interest` at any sane zoom anyway. Nothing bakes or
/// shows that far out, so clamping its magnitude changes nothing a user could
/// see; it just bounds the tile-grid work to a knowable ceiling. Worst case
/// (`w == h == cap`) is `(MAX_MODIFIER_BOX_SPAN / TILE_SIZE)²` ≈ 16,384 tiles:
/// fast, allocation-cheap, and still generous (128 tiles ≈ 65k world units per
/// edge: far past anything a real node reaches).
pub const MAX_MODIFIER_BOX_SPAN: f32 = 65_536.0;

/// Clamp `v`'s MAGNITUDE to `MAX_MODIFIER_BOX_SPAN`, preserving sign: a
/// negative `w`/`h` is a legitimate flip (mirrors the base shape's own
/// negative-dimension flip support), not garbage, so this bounds size without
/// forcing non-negativity. NaN is sanitized to `0.0` FIRST, explicitly:
/// `f32::clamp(self, min, max)` only panics on a bad MIN/MAX (ours are fixed,
/// valid constants, so that's moot here); a NaN `self` passes straight
/// through unclamped (documented: "clamp returns NaN if the input is NaN"),
/// which would leave a NaN box override live downstream. The explicit
/// pre-check makes that sanitizing step visible instead of relying on
/// `max`/`min`'s NaN-argument-picks-the-other-side behavior to do it
/// implicitly (which is what clippy's `manual_clamp` lint flags; this IS the
/// two-arg-clamp shape it wants, plus the one extra case `clamp` alone can't
/// cover).
#[cfg(not(feature = "blood"))]
fn clamp_span(v: f32) -> f32 {
    if v.is_nan() {
        return 0.0;
    }
    v.clamp(-MAX_MODIFIER_BOX_SPAN, MAX_MODIFIER_BOX_SPAN)
}

/// Maximum `|skew|` a box override may carry, in degrees.
///
/// The 2×2 determinant of the local matrix is `±cos(skew)`, so the parallelogram
/// collapses to a zero-area segment at 90° and the matrix stops being
/// invertible. The engine refuses to STORE anything at or past that bound
/// (`isPersistableSkew`), but `set_box` sits directly behind the raw FFI entry
/// point with no upstream validation, the same position `MAX_MODIFIER_BOX_SPAN`
/// guards, so the bound is re-imposed here on the value that actually reaches
/// the paint and tile-index matrices.
///
/// 89° leaves `|det| ≈ 0.0175`, far above f32 noise, while every value a real
/// gesture produces is an order of magnitude inside it (the resize path floors
/// its own scale factor for exactly this reason), so the clamp is a no-op for
/// anything the product can generate.
pub const MAX_MODIFIER_SKEW_DEG: f32 = 89.0;

/// Clamp a box override's skew into the invertible band, sanitizing NaN to `0.0`
/// first for the same reason {@link clamp_span} does: `f32::clamp` passes a NaN
/// `self` straight through, which would leave a NaN in every matrix downstream.
#[cfg(not(feature = "blood"))]
fn clamp_skew(v: f32) -> f32 {
    if v.is_nan() {
        return 0.0;
    }
    v.clamp(-MAX_MODIFIER_SKEW_DEG, MAX_MODIFIER_SKEW_DEG)
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_normalize_modifier_box(
        span_limit: f32,
        skew_limit: f32,
        geometry: *mut BoxOverride,
    );
    fn crystal_scene_sort_translation_ids(ids: *mut u32, len: usize) -> u64;
    fn crystal_scene_translation_dense_words(ids: *const u32, len: usize) -> u64;
    fn crystal_scene_translation_dense_bits(
        ids: *const u32,
        len: usize,
        bits: *mut u64,
        word_count: usize,
    );
    fn crystal_scene_apply_local_modifiers(
        boxes: *const BoxOverride,
        box_count: usize,
        corners: *const f32,
        corner_count: usize,
        tx: f32,
        ty: f32,
        effective: *mut EffectiveLocal,
    );
}

#[cfg(feature = "blood")]
fn normalize_box(mut geometry: BoxOverride) -> BoxOverride {
    // SAFETY: geometry is an initialized, exclusively borrowed C-layout record.
    crate::blood::checked(|| unsafe {
        crystal_scene_normalize_modifier_box(
            MAX_MODIFIER_BOX_SPAN,
            MAX_MODIFIER_SKEW_DEG,
            &mut geometry,
        )
    });
    geometry
}

#[cfg(not(feature = "blood"))]
fn normalize_box(mut geometry: BoxOverride) -> BoxOverride {
    geometry.w = clamp_span(geometry.w);
    geometry.h = clamp_span(geometry.h);
    geometry.skew = clamp_skew(geometry.skew);
    geometry
}

/// Gesture overlays keyed by shape id. All maps empty == no active gesture.
///
/// `Clone` because a RESUMABLE offscreen export must own the overlay state it
/// prepared against: its base matrix is computed once at start, but its paint runs
/// across several frames, so reading the LIVE map would let a gesture moving
/// mid-export desync the paint from that matrix. Three small maps, empty at rest.
#[derive(Clone, Default)]
pub struct Modifiers {
    revision: u64,
    membership_revision: u64,
    translation_group_membership_revision: u64,
    translations: HashMap<u32, (f32, f32)>,
    translation_group: Option<TranslationGroup>,
    boxes: HashMap<u32, BoxOverride>,
    corners: HashMap<u32, [f32; 4]>,
}

#[derive(Clone)]
struct TranslationGroup {
    ids: Vec<u32>,
    membership: TranslationMembership,
    translation: (f32, f32),
}

#[derive(Clone)]
enum TranslationMembership {
    Dense { base: u32, bits: Vec<u64> },
    Sparse(HashSet<u32>),
}

impl TranslationMembership {
    #[cfg(feature = "blood")]
    fn new(ids: &[u32]) -> Self {
        // SAFETY: ids is a sorted, deduplicated immutable slice.
        let words = crate::blood::checked(|| unsafe {
            crystal_scene_translation_dense_words(ids.as_ptr(), ids.len())
        });
        if words == 0 {
            return Self::Sparse(ids.iter().copied().collect());
        }
        let mut bits = vec![0; words as usize];
        // SAFETY: Blood computed the needed extent for this exact input, and
        // bits is an initialized, separately owned output slice.
        crate::blood::checked(|| unsafe {
            crystal_scene_translation_dense_bits(
                ids.as_ptr(),
                ids.len(),
                bits.as_mut_ptr(),
                bits.len(),
            )
        });
        Self::Dense { base: ids[0], bits }
    }

    #[cfg(not(feature = "blood"))]
    fn new(ids: &[u32]) -> Self {
        let Some((&first, &last)) = ids.first().zip(ids.last()) else {
            return Self::Sparse(HashSet::new());
        };
        let span = u64::from(last) - u64::from(first) + 1;
        let words = span.div_ceil(64);
        // Dense membership is both faster and smaller for the common document
        // shape where ids in one selection occupy a compact range. Keep a hard
        // ceiling and a density requirement so imported sparse ids can never
        // turn one gesture into a large allocation.
        if span <= ids.len() as u64 * 8 && words <= 16_384 {
            let mut bits = vec![0u64; words as usize];
            for &id in ids {
                let offset = u64::from(id - first);
                bits[(offset / 64) as usize] |= 1u64 << (offset % 64);
            }
            Self::Dense { base: first, bits }
        } else {
            Self::Sparse(ids.iter().copied().collect())
        }
    }

    #[inline]
    fn contains(&self, id: u32) -> bool {
        match self {
            Self::Dense { base, bits } => {
                let Some(offset) = id.checked_sub(*base).map(u64::from) else {
                    return false;
                };
                bits.get((offset / 64) as usize)
                    .is_some_and(|word| word & (1u64 << (offset % 64)) != 0)
            }
            Self::Sparse(ids) => ids.contains(&id),
        }
    }
}

impl Modifiers {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record a translation overlay for `id`. Last-write-wins.
    pub fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) -> bool {
        let previous = self.translations.insert(id, (tx, ty));
        self.membership_revision = self
            .membership_revision
            .wrapping_add(u64::from(previous.is_none()));
        let changed = previous != Some((tx, ty));
        self.revision = self.revision.wrapping_add(u64::from(changed));
        changed
    }

    /// Define one shared-translation group. Membership changes once at gesture
    /// start; later pointer frames update only the two scalar translation values.
    pub fn set_translation_group(&mut self, ids: &[u32], tx: f32, ty: f32) -> bool {
        if ids.is_empty() {
            return false;
        }
        let mut ids = ids.to_vec();
        #[cfg(feature = "blood")]
        {
            // SAFETY: ids is an owned, initialized slice exclusively lent to
            // Blood for the in-place sort and compaction.
            let count = crate::blood::checked(|| unsafe {
                crystal_scene_sort_translation_ids(ids.as_mut_ptr(), ids.len())
            });
            ids.truncate(count as usize);
        }
        #[cfg(not(feature = "blood"))]
        {
            ids.sort_unstable();
            ids.dedup();
        }
        let next = TranslationGroup {
            membership: TranslationMembership::new(&ids),
            ids,
            translation: (tx, ty),
        };
        let changed = self.translation_group.as_ref().is_none_or(|current| {
            current.ids != next.ids || current.translation != next.translation
        });
        let membership_changed = self
            .translation_group
            .as_ref()
            .is_none_or(|current| current.ids != next.ids);
        self.translation_group = Some(next);
        self.membership_revision = self
            .membership_revision
            .wrapping_add(u64::from(membership_changed));
        self.revision = self.revision.wrapping_add(u64::from(changed));
        self.translation_group_membership_revision = self
            .translation_group_membership_revision
            .wrapping_add(u64::from(membership_changed));
        changed
    }

    /// Update a previously-defined group without touching its membership.
    pub fn update_translation_group(&mut self, tx: f32, ty: f32) -> bool {
        let Some(group) = self.translation_group.as_mut() else {
            return false;
        };
        let next = (tx, ty);
        if group.translation == next {
            return false;
        }
        group.translation = next;
        self.revision = self.revision.wrapping_add(1);
        true
    }

    pub(crate) fn translation_group_value(&self) -> Option<(f32, f32)> {
        self.translation_group
            .as_ref()
            .map(|group| group.translation)
    }

    pub(crate) fn translation_group_membership_revision(&self) -> u64 {
        self.translation_group_membership_revision
    }

    /// Whether the complete overlay is exactly one translation group. Unlike
    /// `common_translation_for_roots`, membership may be a strict subset of the
    /// authored roots; callers must therefore preserve paint order instead of
    /// translating the committed scene tiles as one unit.
    pub(crate) fn is_pure_translation_group(&self) -> bool {
        (self.translations.is_empty() && self.boxes.is_empty() && self.corners.is_empty())
            && self.translation_group.is_some()
    }

    pub(crate) fn active_translation_roots(&self) -> impl Iterator<Item = u32> + '_ {
        self.translations.keys().copied().chain(
            self.translation_group
                .iter()
                .flat_map(|group| group.ids.iter().copied()),
        )
    }

    pub(crate) fn active_ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.active_translation_roots()
            .chain(self.boxes.keys().copied())
            .chain(self.corners.keys().copied())
    }

    pub(crate) fn membership_revision(&self) -> u64 {
        self.membership_revision
    }

    /// Record a full-box override for `id` (resize / rotate / scale gesture).
    /// Replaces the shape's x/y/w/h/rotation/skew/flip in `effective_local`; an
    /// active translation overlay still adds on top. Last-write-wins. `w`/`h`
    /// are magnitude-clamped to `MAX_MODIFIER_BOX_SPAN` (P0 #14) and `skew` to
    /// `MAX_MODIFIER_SKEW_DEG`; see their docs for why these are clamps, not
    /// rejections.
    #[allow(clippy::too_many_arguments)]
    pub fn set_box(
        &mut self,
        id: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
        skew: f32,
        flip_horizontal: bool,
    ) -> bool {
        let next = normalize_box(BoxOverride {
            x,
            y,
            w,
            h,
            rotation,
            skew,
            flip_horizontal,
        });
        let previous = self.boxes.insert(id, next);
        self.membership_revision = self
            .membership_revision
            .wrapping_add(u64::from(previous.is_none()));
        let changed = previous != Some(next);
        self.revision = self.revision.wrapping_add(u64::from(changed));
        changed
    }

    /// Record a corner-radius override for `id` (`[tl, tr, br, bl]`).
    /// Last-write-wins.
    pub fn set_corner(&mut self, id: u32, radii: [f32; 4]) -> bool {
        let previous = self.corners.insert(id, radii);
        self.membership_revision = self
            .membership_revision
            .wrapping_add(u64::from(previous.is_none()));
        let changed = previous != Some(radii);
        self.revision = self.revision.wrapping_add(u64::from(changed));
        changed
    }

    /// The raw translation overlay for `id`, `(0, 0)` when none.
    fn translation(&self, id: u32) -> (f32, f32) {
        self.translations.get(&id).copied().unwrap_or_else(|| {
            self.translation_group
                .as_ref()
                .filter(|group| group.membership.contains(id))
                .map_or((0.0, 0.0), |group| group.translation)
        })
    }

    /// Shared translation when this modifier set is a pure translation of every
    /// supplied root. The renderer uses this narrow semantic query to promote a
    /// whole-scene gesture to the compositor without exposing modifier storage.
    pub(crate) fn common_translation_for_roots(&self, roots: &[u32]) -> Option<(f32, f32)> {
        if roots.is_empty()
            || !self.boxes.is_empty()
            || !self.corners.is_empty()
            || (!self.translations.is_empty() && self.translations.len() != roots.len())
        {
            return None;
        }
        if let Some(group) = &self.translation_group {
            if !self.translations.is_empty()
                || group.ids.len() != roots.len()
                || !roots.iter().all(|&id| group.membership.contains(id))
            {
                return None;
            }
            return Some(group.translation);
        }
        let first = self.translations.get(&roots[0]).copied()?;
        roots
            .iter()
            .all(|id| self.translations.get(id).copied() == Some(first))
            .then_some(first)
    }

    /// The shape's gesture-effective local values: base shape, with the box
    /// override replacing x/y/w/h/rotation/skew/flip and the corner override
    /// replacing the radii when set, then the translation added onto x/y (box
    /// first, translation on top: the pinned composition order).
    pub fn effective_local(&self, shape: &Shape) -> EffectiveLocal {
        self.apply_local(shape.id, EffectiveLocal::from_shape(shape))
    }

    pub(crate) fn revision(&self) -> u64 {
        self.revision
    }

    #[cfg(feature = "blood")]
    pub(crate) fn apply_local(&self, id: u32, mut eff: EffectiveLocal) -> EffectiveLocal {
        let geometry = self
            .boxes
            .get(&id)
            .map(std::slice::from_ref)
            .unwrap_or_default();
        let radii = self
            .corners
            .get(&id)
            .map(|radii| radii.as_slice())
            .unwrap_or_default();
        let (tx, ty) = self.translation(id);
        // SAFETY: the modifier slices come from immutable maps, have the
        // declared lengths, and are disjoint from the initialized output.
        crate::blood::checked(|| unsafe {
            crystal_scene_apply_local_modifiers(
                geometry.as_ptr(),
                geometry.len(),
                radii.as_ptr(),
                radii.len(),
                tx,
                ty,
                &mut eff,
            )
        });
        eff
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn apply_local(&self, id: u32, mut eff: EffectiveLocal) -> EffectiveLocal {
        if let Some(b) = self.boxes.get(&id) {
            eff.x = b.x;
            eff.y = b.y;
            eff.w = b.w;
            eff.h = b.h;
            eff.rotation = b.rotation;
            eff.skew = b.skew;
            eff.flip_horizontal = b.flip_horizontal;
        }
        if let Some(&radii) = self.corners.get(&id) {
            eff.corner_radius = radii;
        }
        let (tx, ty) = self.translation(id);
        eff.x += tx;
        eff.y += ty;
        eff
    }

    /// Whether any overlay is active. NOTE: the paint walk does NOT branch on
    /// this; empty-map HashMap lookups are branch-cheap and dirty-tile paints
    /// are Skia-dominated, so a fast path would be premature (review verdict).
    pub fn is_empty(&self) -> bool {
        self.translations.is_empty()
            && self.translation_group.is_none()
            && self.boxes.is_empty()
            && self.corners.is_empty()
    }

    /// The active full-box override's `(w, h)` for `id`, `None` when no resize /
    /// scale / rotate box is in flight on it. The text-layout pre-pass reads this
    /// to re-wrap a text node to its LIVE resize width each frame (the box isn't
    /// folded into the committed `Shape`, so the layout would otherwise wrap to the
    /// stale committed width until commit). Width-only here: geometry consumers
    /// that need x/y/rotation use `effective_local`.
    pub fn box_dims(&self, id: u32) -> Option<(f32, f32)> {
        self.boxes.get(&id).map(|b| (b.w, b.h))
    }

    /// The local body dimensions used to paint this shape during a resize.
    pub(crate) fn effective_size(&self, shape: &Shape) -> (f32, f32) {
        self.box_dims(shape.id).unwrap_or((shape.w, shape.h))
    }

    /// Return the ids that had overlays of ANY kind (the dirty ids the
    /// renderer must re-sync tiles for) AND clear all overlays. An id with
    /// several overlay kinds appears once. A second `clean()` returns an
    /// empty Vec. Order is unspecified.
    pub fn clean(&mut self) -> Vec<u32> {
        let had_translation_group = self.translation_group.is_some();
        let ids: HashSet<u32> = self
            .translations
            .keys()
            .chain(
                self.translation_group
                    .iter()
                    .flat_map(|group| group.ids.iter()),
            )
            .chain(self.boxes.keys())
            .chain(self.corners.keys())
            .copied()
            .collect();
        if !ids.is_empty() {
            self.revision = self.revision.wrapping_add(1);
            self.membership_revision = self.membership_revision.wrapping_add(1);
        }
        self.translation_group_membership_revision = self
            .translation_group_membership_revision
            .wrapping_add(u64::from(had_translation_group));
        self.translations.clear();
        self.translation_group = None;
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
        mods.set_modifier(7, 3.0, 4.0);
        assert_eq!(mods.translation(7), (3.0, 4.0));
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!((eff.x, eff.y), (13.0, 24.0));
    }

    #[test]
    fn effective_local_defaults_to_shape_values() {
        let mods = Modifiers::new();
        let mut shape = base_shape(7);
        shape.skew = 12.0;
        shape.flip_horizontal = true;
        let eff = mods.effective_local(&shape);
        assert_eq!(
            (eff.x, eff.y, eff.w, eff.h, eff.rotation),
            (10.0, 20.0, 50.0, 60.0, 5.0)
        );
        assert_eq!(eff.corner_radius, [1.0, 2.0, 3.0, 4.0]);
        assert_eq!(eff.skew, 12.0);
        assert!(eff.flip_horizontal);
    }

    #[test]
    fn set_box_overrides_geometry_and_rotation() {
        let mut mods = Modifiers::new();
        mods.set_box(7, 100.0, 110.0, 200.0, 220.0, 45.0, 0.0, false);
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

    // ── The overlay carries the shear and the mirror bit ─────────────────

    /// A resize of a multi-selection SHEARS a member that sits at an angle to
    /// the selection box, and dragging a handle past its anchor MIRRORS it.
    /// Both are fields of the local box, so an override that replaced only
    /// x/y/w/h/rotation would preview a rectangle for a parallelogram and no
    /// reflection at all: the shape would square up and flip on release.
    ///
    /// The base shape carries the OPPOSITE of each, so a `set_box` that dropped
    /// either field would leave the committed value visible and this test would
    /// read it back.
    #[test]
    fn set_box_overrides_the_shear_and_the_mirror_bit() {
        let mut sheared = base_shape(7);
        sheared.skew = 12.0;
        sheared.flip_horizontal = false;

        let mut mods = Modifiers::new();
        mods.set_box(7, 100.0, 110.0, 200.0, 220.0, 45.0, -30.0, true);
        let eff = mods.effective_local(&sheared);
        assert_eq!(eff.skew, -30.0);
        assert!(eff.flip_horizontal);

        // …and the other direction: an override that mirrors nothing clears a
        // committed mirror, because the box REPLACES rather than merges.
        let mut mirrored = base_shape(7);
        mirrored.flip_horizontal = true;
        mods.set_box(7, 0.0, 0.0, 10.0, 10.0, 0.0, 0.0, false);
        let eff = mods.effective_local(&mirrored);
        assert_eq!(eff.skew, 0.0);
        assert!(!eff.flip_horizontal);
    }

    #[test]
    fn set_box_clamps_skew_into_the_invertible_band() {
        // The determinant of the local matrix is `±cos(skew)`: at 90° it is zero
        // and the parallelogram has collapsed. The FFI entry point has no
        // upstream validation, so a corrupted value must land at the bound.
        let mut mods = Modifiers::new();
        mods.set_box(7, 0.0, 0.0, 10.0, 10.0, 0.0, 1_000.0, false);
        assert_eq!(
            mods.effective_local(&base_shape(7)).skew,
            MAX_MODIFIER_SKEW_DEG
        );
        mods.set_box(7, 0.0, 0.0, 10.0, 10.0, 0.0, -1_000.0, false);
        assert_eq!(
            mods.effective_local(&base_shape(7)).skew,
            -MAX_MODIFIER_SKEW_DEG
        );
        // …and the bound itself is invertible, which is the point of clamping
        // rather than passing the value through.
        assert!(MAX_MODIFIER_SKEW_DEG.to_radians().cos().abs() > 1e-3);

        // Same reasoning as the NaN span guard: `f32::clamp` passes NaN through,
        // and a NaN skew would poison every matrix built from this overlay.
        mods.set_box(7, 0.0, 0.0, 10.0, 10.0, 0.0, f32::NAN, false);
        let eff = mods.effective_local(&base_shape(7));
        assert!(
            eff.skew.is_finite(),
            "skew must not stay NaN, got {}",
            eff.skew
        );

        // Every value a real gesture produces is far inside the bound: the
        // clamp must not perturb one.
        mods.set_box(7, 0.0, 0.0, 10.0, 10.0, 0.0, -17.25, false);
        assert_eq!(mods.effective_local(&base_shape(7)).skew, -17.25);
    }

    #[test]
    fn set_corner_overrides_radii_only() {
        let mut mods = Modifiers::new();
        mods.set_corner(7, [9.0, 9.0, 9.0, 9.0]);
        assert!(!mods.is_empty());
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!(eff.corner_radius, [9.0; 4]);
        // Geometry stays the shape's own.
        assert_eq!(
            (eff.x, eff.y, eff.w, eff.h, eff.rotation),
            (10.0, 20.0, 50.0, 60.0, 5.0)
        );
    }

    #[test]
    fn translation_composes_on_top_of_box_override() {
        // Composition order is pinned: box REPLACES the base x/y, then the
        // translation ADDS on top, not the other way around.
        let mut mods = Modifiers::new();
        mods.set_box(7, 100.0, 110.0, 200.0, 220.0, 0.0, 0.0, false);
        mods.set_modifier(7, 5.0, -5.0);
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!((eff.x, eff.y), (105.0, 105.0));
        assert_eq!((eff.w, eff.h), (200.0, 220.0));
    }

    #[test]
    fn shared_translation_group_updates_scalars_without_changing_membership() {
        let mut mods = Modifiers::new();
        assert!(mods.set_translation_group(&[7, 8, 8], 3.0, 4.0));
        let membership_revision = mods.translation_group_membership_revision();
        assert_eq!(mods.translation(7), (3.0, 4.0));
        assert_eq!(mods.translation(8), (3.0, 4.0));
        assert_eq!(mods.translation(9), (0.0, 0.0));

        assert!(mods.update_translation_group(9.0, -2.0));
        assert_eq!(
            mods.translation_group_membership_revision(),
            membership_revision,
            "scalar pointer updates must retain structural gesture plans"
        );
        assert_eq!(mods.translation(7), (9.0, -2.0));
        assert_eq!(mods.translation(8), (9.0, -2.0));
        assert!(!mods.update_translation_group(9.0, -2.0));

        let mut cleaned = mods.clean();
        cleaned.sort_unstable();
        assert_eq!(cleaned, vec![7, 8]);
        assert_ne!(
            mods.translation_group_membership_revision(),
            membership_revision,
            "gesture end must invalidate retained structural plans"
        );
        assert!(mods.is_empty());
        assert_eq!(mods.translation(7), (0.0, 0.0));
    }

    #[test]
    fn shared_translation_group_rejects_empty_membership() {
        let mut mods = Modifiers::new();
        assert!(!mods.set_translation_group(&[], 3.0, 4.0));
        assert!(mods.is_empty());
        assert!(!mods.update_translation_group(5.0, 6.0));
    }

    #[test]
    fn compact_translation_group_uses_bounded_dense_membership() {
        let ids: Vec<u32> = (10_000..20_000).collect();
        let membership = TranslationMembership::new(&ids);
        let TranslationMembership::Dense { base, bits } = &membership else {
            panic!("a compact id range should use dense membership");
        };
        assert_eq!(*base, 10_000);
        assert_eq!(bits.len(), 10_000usize.div_ceil(64));
        assert!(membership.contains(10_000));
        assert!(membership.contains(19_999));
        assert!(!membership.contains(9_999));
        assert!(!membership.contains(20_000));
    }

    #[test]
    fn sparse_translation_group_does_not_allocate_for_its_id_span() {
        let ids = [1, 1_000_000, u32::MAX];
        let membership = TranslationMembership::new(&ids);
        assert!(matches!(membership, TranslationMembership::Sparse(_)));
        assert!(ids.into_iter().all(|id| membership.contains(id)));
        assert!(!membership.contains(2));
    }

    #[test]
    fn clean_returns_all_modified_ids() {
        let mut mods = Modifiers::new();
        mods.set_modifier(2, 1.0, 1.0);
        mods.set_modifier(7, 2.0, 2.0);
        let mut cleaned = mods.clean();
        cleaned.sort_unstable();
        assert_eq!(cleaned, vec![2, 7]);
        assert!(mods.clean().is_empty());
    }

    // ── P0 #14: box-override span cap ────────────────────────────────────

    #[test]
    fn set_box_clamps_giant_dimensions_to_the_span_cap() {
        // The audit's worked example (~1e9 world units) must land at the cap,
        // not pass through raw. This is what keeps `update_subtree_tiles`'s
        // derived `TileRange` bounded.
        let mut mods = Modifiers::new();
        mods.set_box(
            7,
            0.0,
            0.0,
            1_000_000_000.0,
            1_000_000_000.0,
            0.0,
            0.0,
            false,
        );
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!(eff.w, MAX_MODIFIER_BOX_SPAN);
        assert_eq!(eff.h, MAX_MODIFIER_BOX_SPAN);

        // A negative w/h is a legitimate flip (mirrors the base shape's own
        // flip support): the clamp must bound MAGNITUDE, not force a sign.
        mods.set_box(
            7,
            0.0,
            0.0,
            -1_000_000_000.0,
            -1_000_000_000.0,
            0.0,
            0.0,
            false,
        );
        let eff = mods.effective_local(&base_shape(7));
        assert_eq!(eff.w, -MAX_MODIFIER_BOX_SPAN);
        assert_eq!(eff.h, -MAX_MODIFIER_BOX_SPAN);

        // A NaN w/h must never reach `f32::clamp` downstream (chrome's P0 #16
        // panics exactly this way): `clamp_span`'s max/min composition must
        // saturate NaN to a finite value instead of propagating it.
        mods.set_box(7, 0.0, 0.0, f32::NAN, f32::NAN, 0.0, 0.0, false);
        let eff = mods.effective_local(&base_shape(7));
        assert!(eff.w.is_finite(), "w must not stay NaN, got {}", eff.w);
        assert!(eff.h.is_finite(), "h must not stay NaN, got {}", eff.h);
    }

    #[test]
    fn clean_covers_box_and_corner_ids_deduplicated() {
        let mut mods = Modifiers::new();
        mods.set_modifier(1, 1.0, 1.0);
        mods.set_box(2, 0.0, 0.0, 10.0, 10.0, 0.0, 0.0, false);
        mods.set_corner(3, [4.0; 4]);
        // Id 2 also gets a translation: must appear ONCE in the cleaned set.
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
