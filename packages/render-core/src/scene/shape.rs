// Flat shape record mirrored from the TS delta boundary. One per node; the
// hierarchy is reconstructed from `parent` links (engine model), not stored
// as a child list on the shape.

use crate::delta::generated_layout_v2::{
    INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT, KIND_ARROW, KIND_ELLIPSE, KIND_FRAME, KIND_GROUP,
    KIND_IMAGE, KIND_INSTANCE, KIND_LINE, KIND_PATH, KIND_POLYGON, KIND_RECT, KIND_SECTION,
    KIND_SLICE, KIND_STAR, KIND_TEXT,
};

use super::paint_data::{BlendMode, Effect, Fill, ImageRef, Paint, PathData, PointsData, Stroke};
use crate::text::doc::TextData;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

/// Supported node kinds. Maps from the `KIND_*` byte constants in the
/// generated layout. An unknown kind value is a hard error upstream
/// (fail-fast), never a silent default.
#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Rect,
    Frame,
    Ellipse,
    Line,
    Arrow,
    Path,
    Slice,
    Section,
    Image,
    /// A component instance (C.7, §14.5). A `frame`-typed engine node carrying
    /// the `instance` component; on the wire it is its OWN kind so the mirror
    /// snapshots its variant subtree to an offscreen surface instead of painting
    /// a bare frame body. The interned variant id rides in CORE `_reserved` and
    /// lands on `Shape::instance_variant`.
    Instance,
    /// A text node (phase 5). Its decoded paragraphs/spans land on `Shape::text`.
    Text,
    /// A group: a BODY-LESS pass-through container (≈ a frame with no fills/
    /// strokes and `clip_content == false`). On the wire it carries no fill/
    /// stroke/clip sections; it MAY carry opacity/blend/effects (1:1 Figma:
    /// the engine seeds an `effects` bag). In the paint walk it establishes the
    /// child container + applies its own opacity/blend/effect layers, and its
    /// children paint THROUGH: the container decisions are structure-driven
    /// (`children_of`), so no per-kind body work runs for it.
    Group,
    /// A parametric regular polygon. Its validated parameters live in
    /// `Shape::radial`; render-core derives the contour from the effective box.
    Polygon,
    /// A parametric star. Same as `Polygon`, with an inner-radius ratio that
    /// interleaves one inner anchor between each outer anchor.
    Star,
}

impl Kind {
    /// Map a raw kind byte to a `Kind`, or `None` if the value is unrecognised.
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            KIND_RECT => Some(Kind::Rect),
            KIND_FRAME => Some(Kind::Frame),
            KIND_ELLIPSE => Some(Kind::Ellipse),
            KIND_LINE => Some(Kind::Line),
            KIND_ARROW => Some(Kind::Arrow),
            KIND_PATH => Some(Kind::Path),
            KIND_SLICE => Some(Kind::Slice),
            KIND_SECTION => Some(Kind::Section),
            KIND_IMAGE => Some(Kind::Image),
            KIND_INSTANCE => Some(Kind::Instance),
            KIND_TEXT => Some(Kind::Text),
            KIND_GROUP => Some(Kind::Group),
            KIND_POLYGON => Some(Kind::Polygon),
            KIND_STAR => Some(Kind::Star),
            _ => None,
        }
    }
}

/// Validated parametric inputs for a polygon or star silhouette.
///
/// `inner_ratio == None` selects a regular polygon. `Some(ratio)` interleaves
/// one inner anchor between each pair of outer anchors. The delta reader
/// attaches this scene-owned model to `Shape`, and the radial geometry kernel
/// consumes the same type so no render-local duplicate can drift from it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RadialShapeData {
    pub point_count: u16,
    pub inner_ratio: Option<f32>,
}

/// One instance component-property VALUE (B.1a: CP component-properties). The
/// wire carries the value's kind byte so the reader round-trips all three
/// property flavors even though only `Bool` is READ by the paint walk today:
///
/// * `Bool`: a `boolean` def's value → drives a variant-child's `visible` ref
///   (the ONLY kind resolved in paint for B.1a).
/// * `Text`: a `text` def's value → a variant-child's `characters` ref (decoded
///   now; PAINTED by CP-D).
/// * `Ref`: an `instanceSwap` def's value = an interned target id → a nested
///   instance's `mainComponent` ref (decoded now; PAINTED by CP-E).
///
/// Decoding all three keeps the wire stable across CP-D / CP-E. Those tasks
/// extend the paint resolution without a delta re-bump.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum PropValue {
    Bool(bool),
    Text(String),
    Ref(u32),
}

/// The swap values among component-property `values`: `(definition, target)`
/// for every `Ref` naming a variant (`0` names none). The one statement of
/// which values swap a nested instance, read by the paint walk's swap lens and
/// by every index of which variants a node may draw.
pub fn swap_values(values: &[(u32, PropValue)]) -> impl Iterator<Item = (u32, u32)> + '_ {
    values.iter().filter_map(|(definition, value)| match value {
        PropValue::Ref(target) if *target != 0 => Some((*definition, *target)),
        _ => None,
    })
}

/// Canonical per-instance values projected onto source nodes while painting an
/// instance's active variant. The source tree remains immutable; records are a
/// compact read lens keyed by the source node's interned id.
#[derive(Clone, Debug, PartialEq)]
pub struct InstanceOverrides {
    pub hash: u64,
    pub records: Vec<InstanceNodeOverride>,
}

pub fn scoped_instance_override_hash(hash: u64, scope: &[u32]) -> u64 {
    if scope.is_empty() {
        return hash;
    }
    let mut hasher = DefaultHasher::new();
    "instance-override-scope".hash(&mut hasher);
    hash.hash(&mut hasher);
    scope.hash(&mut hasher);
    let scoped = hasher.finish();
    if scoped == 0 {
        1
    } else {
        scoped
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct InstanceNodeOverride {
    pub source_id: u32,
    pub scope: Vec<u32>,
    pub core_mask: u16,
    pub section_mask: u16,
    pub opacity: f32,
    pub visible: bool,
    pub clip_content: bool,
    pub blend_mode: BlendMode,
    pub instance_variant: Option<u32>,
    pub corner_radius: [f32; 4],
    pub corner_smoothing: f32,
    pub width: f32,
    pub height: f32,
    pub x: f32,
    pub y: f32,
    pub fills: Vec<Fill>,
    pub strokes: Vec<Stroke>,
    pub effects: Vec<Effect>,
    pub points: Option<PointsData>,
    pub path: Option<PathData>,
    pub radial: Option<RadialShapeData>,
    pub image: Option<ImageRef>,
    pub text: Option<TextData>,
    pub component_prop_refs: Option<[Option<u32>; 3]>,
    pub component_props: Option<Vec<(u32, PropValue)>>,
}

impl Default for InstanceNodeOverride {
    fn default() -> Self {
        Self {
            source_id: 0,
            scope: Vec::new(),
            core_mask: 0,
            section_mask: 0,
            opacity: 1.0,
            visible: true,
            clip_content: false,
            blend_mode: BlendMode::Normal,
            instance_variant: None,
            corner_radius: [0.0; 4],
            corner_smoothing: 0.0,
            width: 0.0,
            height: 0.0,
            x: 0.0,
            y: 0.0,
            fills: Vec::new(),
            strokes: Vec::new(),
            effects: Vec::new(),
            points: None,
            path: None,
            radial: None,
            image: None,
            text: None,
            component_prop_refs: None,
            component_props: None,
        }
    }
}

/// A single mirrored shape. `parent == 0` means root (no parent).
///
/// Paint sections (`fills` / `strokes` / `effects` / `points` / `path` /
/// `image`) come straight off the wire; the render layer interprets them at
/// paint time.
#[derive(Clone, Debug, PartialEq)]
pub struct Shape {
    pub id: u32,
    pub parent: u32,
    pub kind: Kind,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    /// Deviation of the Y axis from perpendicular, in DEGREES (0 = a rectangle).
    /// The X axis is `(cos θ, sin θ)` and the Y axis is
    /// `(cos(θ + 90° − skew), sin(θ + 90° − skew))`: both UNIT vectors, so
    /// `w`/`h` are the parallelogram's SIDE LENGTHS. The engine rejects
    /// `|skew| >= 90°` at every persistence boundary, so this side may assume
    /// the local matrix is invertible. Consumed ONLY through
    /// `render::transform::local_matrix` / `scene::shapes_pool::local_affine`.
    pub skew: f32,
    pub opacity: f32,
    pub visible: bool,
    pub clip_content: bool,
    pub flip_horizontal: bool,
    /// A Component Set: its editor-only dashed wrapper paints in z-order with
    /// content (`render::paint::component_set`), never in exports.
    pub component_set: bool,
    /// An authored variant that counts toward its parent Component Set's wrapper.
    pub component_variant: bool,
    pub blend_mode: BlendMode,
    // Corner order [tl, tr, br, bl] (engine model).
    pub corner_radius: [f32; 4],
    pub corner_smoothing: f32,
    pub fills: Vec<Fill>,
    pub strokes: Vec<Stroke>,
    pub effects: Vec<Effect>,
    /// Presence mask for appearance sections carried by an INSTANCE. Unlike an
    /// ordinary shape, an instance uses these vectors as a read-only override
    /// payload for its active variant root. Presence matters independently of
    /// item count: an emitted zero-count section is an explicit empty override.
    /// Only the fills/strokes/effects section bits may be set here.
    pub instance_appearance_overrides: u16,
    /// Polyline data: line/arrow kinds only.
    pub points: Option<PointsData>,
    pub path: Option<PathData>,
    /// Validated polygon/star parameters. Present only for those two kinds;
    /// authored paths remain exclusively in `path`.
    pub radial: Option<RadialShapeData>,
    pub image: Option<ImageRef>,
    /// Decoded text container: `text` kind only; `None` for every other kind.
    pub text: Option<TextData>,
    /// The interned id of the variant subtree an `instance` node snapshots (C.7).
    /// `Some(id)` ONLY when `kind == Instance` and the wire `_reserved` was
    /// non-zero (a live, serializable variant); `Some(0)` is normalised to `None`
    /// by the reader: a missing/unresolvable variant snapshots nothing.
    pub instance_variant: Option<u32>,
    /// B.1a + CP-E: the interned def-ids this node's `[visible, characters,
    /// mainComponent]` are bound to (the mainstream tool's `componentPropertyReferences`), in
    /// that FIXED order. Each slot is `Some(defId)` when bound, `None` otherwise.
    /// Landed on a VARIANT-CHILD (non-instance) AND on a NESTED INSTANCE: an
    /// instance's section carries this as a prefix BEFORE its own values, so a
    /// nested instance is both swap-controlled (slot 2 = `mainComponent`) and an
    /// instance with values. Slot 0 (`visible`) drives the B.1a visibility lens;
    /// slot 2 (`mainComponent`) drives the CP-E instance-swap lens; slot 1
    /// (`characters`) is decoded for CP-D.
    pub component_prop_refs: Option<[Option<u32>; 3]>,
    /// B.1a, on an INSTANCE node: this instance's resolved component-property
    /// VALUES (`componentProperties.values`), as `(interned defId, value)` pairs
    /// in wire order. `Some(..)` only when the wire carried a componentProps
    /// section for an instance. The paint walk resolves a variant-child's
    /// `visible` ref against these; `props_hash` (the snapshot cache key) is a
    /// stable digest of the REFERENCED subset (see `snapshot_variants`).
    pub component_props: Option<Vec<(u32, PropValue)>>,
    /// Descendant-aware canonical override lens for this instance. The hash is
    /// the deterministic digest authored by Engine and participates in the
    /// snapshot cache identity; records carry effective values for exactly the
    /// source nodes and fields named by their masks.
    pub instance_overrides: Option<InstanceOverrides>,
}

/// The classes of inputs one edit of a node changed. `BODY` is the node's own
/// recorded drawing; the others say what else a retained painter must refresh.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NodeChange(u8);

#[cfg(feature = "blood")]
#[repr(C)]
struct EditCore {
    parent: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    skew: f32,
    opacity: f32,
    corner_radius: [f32; 4],
    corner_smoothing: f32,
    blend: u8,
    visible: bool,
    clip_content: bool,
    flip_horizontal: bool,
    component_set: bool,
    component_variant: bool,
}

#[cfg(feature = "blood")]
impl From<&Shape> for EditCore {
    fn from(shape: &Shape) -> Self {
        Self {
            parent: shape.parent,
            x: shape.x,
            y: shape.y,
            w: shape.w,
            h: shape.h,
            rotation: shape.rotation,
            skew: shape.skew,
            opacity: shape.opacity,
            corner_radius: shape.corner_radius,
            corner_smoothing: shape.corner_smoothing,
            blend: shape.blend_mode.to_byte(),
            visible: shape.visible,
            clip_content: shape.clip_content,
            flip_horizontal: shape.flip_horizontal,
            component_set: shape.component_set,
            component_variant: shape.component_variant,
        }
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_classify_shape_update(
        old: *const EditCore,
        next: *const EditCore,
        body_payload: bool,
        effects: bool,
        structure: bool,
    ) -> u8;
}

impl NodeChange {
    pub const NONE: Self = Self(0);
    /// Fills, strokes, text, image, geometry payload, size: its own drawing.
    pub const BODY: Self = Self(1);
    /// Opacity, blend, clip, corners and effects: how it and its subtree compose.
    pub const SCOPE: Self = Self(1 << 1);
    /// Position, size, rotation, skew or reflection.
    pub const PLACEMENT: Self = Self(1 << 2);
    /// Inserted, removed or reparented.
    pub const HIERARCHY: Self = Self(1 << 3);
    /// Moved among its siblings.
    pub const ORDER: Self = Self(1 << 4);
    pub const VISIBILITY: Self = Self(1 << 5);
    /// Kind, effects and instance inputs: what the node is, not only what it
    /// draws. A retained traversal is rebuilt for these.
    pub const RESTRUCTURE: Self = Self(1 << 6);

    #[cfg(feature = "blood")]
    pub(crate) fn bits(self) -> u8 {
        self.0
    }

    pub fn contains(self, other: Self) -> bool {
        self.0 & other.0 == other.0
    }

    /// Whether any flag of `other` is set.
    pub fn intersects(self, other: Self) -> bool {
        self.0 & other.0 != 0
    }

    pub fn is_empty(self) -> bool {
        self.0 == 0
    }
}

impl std::ops::BitOr for NodeChange {
    type Output = Self;
    fn bitor(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }
}

impl std::ops::BitOrAssign for NodeChange {
    fn bitor_assign(&mut self, other: Self) {
        self.0 |= other.0;
    }
}

impl Shape {
    /// Classify `self` as the replacement of `old`. Both are destructured without
    /// `..`, so a new field cannot compile until it is given a class here.
    #[cfg(feature = "blood")]
    pub fn change_from(&self, old: &Shape) -> NodeChange {
        // Primitive fields are compared in Blood. Complex payload equality
        // borrows the renderer's existing owned scene representations.
        let Shape {
            id: _,
            parent: _,
            kind,
            x: _,
            y: _,
            w: _,
            h: _,
            rotation: _,
            skew: _,
            opacity: _,
            visible: _,
            clip_content: _,
            flip_horizontal: _,
            component_set: _,
            component_variant: _,
            blend_mode: _,
            corner_radius: _,
            corner_smoothing: _,
            fills,
            strokes,
            effects,
            instance_appearance_overrides,
            points,
            path,
            radial,
            image,
            text,
            instance_variant,
            component_prop_refs,
            component_props,
            instance_overrides,
        } = self;
        let body_payload = *fills != old.fills
            || *strokes != old.strokes
            || *text != old.text
            || *points != old.points
            || *path != old.path
            || *radial != old.radial
            || *image != old.image;
        let structure = *kind != old.kind
            || *instance_appearance_overrides != old.instance_appearance_overrides
            || *instance_variant != old.instance_variant
            || *component_prop_refs != old.component_prop_refs
            || *component_props != old.component_props
            || *instance_overrides != old.instance_overrides;
        let previous = EditCore::from(old);
        let next = EditCore::from(self);
        // SAFETY: both C-layout records are immutable throughout the call.
        let bits = crate::blood::checked(|| unsafe {
            crystal_scene_classify_shape_update(
                &previous,
                &next,
                body_payload,
                *effects != old.effects,
                structure,
            )
        });
        NodeChange(bits)
    }

    #[cfg(not(feature = "blood"))]
    pub fn change_from(&self, old: &Shape) -> NodeChange {
        let Shape {
            id: _,
            parent,
            kind,
            x,
            y,
            w,
            h,
            rotation,
            skew,
            opacity,
            visible,
            clip_content,
            flip_horizontal,
            component_set,
            component_variant,
            blend_mode,
            corner_radius,
            corner_smoothing,
            fills,
            strokes,
            effects,
            instance_appearance_overrides,
            points,
            path,
            radial,
            image,
            text,
            instance_variant,
            component_prop_refs,
            component_props,
            instance_overrides,
        } = self;
        use NodeChange as C;
        let mut change = C::NONE;
        let mut mark = |differs: bool, class: NodeChange| {
            if differs {
                change |= class;
            }
        };
        mark(*parent != old.parent, C::HIERARCHY);
        // The body is drawn in local space: only the box size reaches it.
        mark(*x != old.x || *y != old.y, C::PLACEMENT);
        mark(*rotation != old.rotation || *skew != old.skew, C::PLACEMENT);
        mark(*flip_horizontal != old.flip_horizontal, C::PLACEMENT);
        mark(*w != old.w || *h != old.h, C::PLACEMENT | C::BODY);
        mark(*visible != old.visible, C::VISIBILITY);
        mark(
            *opacity != old.opacity || *blend_mode != old.blend_mode,
            C::SCOPE,
        );
        mark(*clip_content != old.clip_content, C::SCOPE);
        mark(*component_set != old.component_set, C::SCOPE | C::BODY);
        mark(*component_variant != old.component_variant, C::RESTRUCTURE);
        mark(
            *corner_radius != old.corner_radius || *corner_smoothing != old.corner_smoothing,
            C::SCOPE | C::BODY,
        );
        mark(
            *fills != old.fills || *strokes != old.strokes || *text != old.text,
            C::BODY,
        );
        mark(
            *points != old.points
                || *path != old.path
                || *radial != old.radial
                || *image != old.image,
            C::BODY,
        );
        // Effects decide the bleed bucket and whether the node is drawn whole.
        mark(*effects != old.effects, C::SCOPE | C::BODY | C::RESTRUCTURE);
        mark(*kind != old.kind, C::BODY | C::RESTRUCTURE);
        mark(
            *instance_appearance_overrides != old.instance_appearance_overrides
                || *instance_variant != old.instance_variant
                || *component_prop_refs != old.component_prop_refs
                || *component_props != old.component_props
                || *instance_overrides != old.instance_overrides,
            C::BODY | C::RESTRUCTURE,
        );
        change
    }

    /// The variants this node may draw INSTEAD of its own `instance_variant`,
    /// itself or through an instance nested under it: every swap target among
    /// its component-property values (whichever definition selects it), and
    /// every variant an override record carries (with the record's own swap
    /// values). A superset of what the paint walk resolves, because which
    /// definition a nested instance binds is a fact of another node.
    pub fn alternate_variants(&self) -> impl Iterator<Item = u32> + '_ {
        let records = self
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        swap_values(self.component_props.as_deref().unwrap_or(&[]))
            .map(|(_, target)| target)
            .chain(records.iter().flat_map(|record| {
                let variant = (record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT
                    != 0)
                    .then_some(record.instance_variant)
                    .flatten();
                variant.into_iter().chain(
                    swap_values(record.component_props.as_deref().unwrap_or(&[]))
                        .map(|(_, target)| target),
                )
            }))
    }

    /// Every variant this node may draw: its own `instance_variant` and its
    /// `alternate_variants`, without repeats.
    pub fn drawn_variants(&self) -> Vec<u32> {
        let mut out: Vec<u32> = self
            .instance_variant
            .into_iter()
            .chain(self.alternate_variants())
            .collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    pub fn visible_image_refs(&self) -> impl Iterator<Item = &ImageRef> {
        self.image
            .iter()
            .chain(self.fills.iter().filter_map(|fill| {
                if !fill.visible {
                    return None;
                }
                match &fill.paint {
                    Paint::Image { image } => Some(image),
                    _ => None,
                }
            }))
            .chain(
                self.text
                    .iter()
                    .flat_map(|text| text.paragraphs.iter())
                    .flat_map(|paragraph| paragraph.spans.iter())
                    .flat_map(|span| span.fills.iter())
                    .filter_map(|fill| {
                        if !fill.visible {
                            return None;
                        }
                        match &fill.paint {
                            Paint::Image { image } => Some(image),
                            _ => None,
                        }
                    }),
            )
    }
}

impl Default for Shape {
    /// A neutral base shape for construction sites that only care about a few
    /// fields (`..Shape::default()`): visible, fully opaque, normal blend,
    /// no paint sections. Geometry zeroed.
    fn default() -> Self {
        Self {
            id: 0,
            parent: 0,
            kind: Kind::Rect,
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            rotation: 0.0,
            skew: 0.0,
            opacity: 1.0,
            visible: true,
            clip_content: false,
            flip_horizontal: false,
            component_set: false,
            component_variant: false,
            blend_mode: BlendMode::Normal,
            corner_radius: [0.0; 4],
            corner_smoothing: 0.0,
            fills: Vec::new(),
            strokes: Vec::new(),
            effects: Vec::new(),
            instance_appearance_overrides: 0,
            points: None,
            path: None,
            radial: None,
            image: None,
            text: None,
            instance_variant: None,
            component_prop_refs: None,
            component_props: None,
            instance_overrides: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{BlendMode, Fill, Kind, NodeChange, Paint, Shape};
    use crate::delta::generated_layout_v2::{KIND_PATH, KIND_POLYGON, KIND_STAR};

    #[test]
    fn every_field_edit_is_classified_and_only_size_and_paint_reach_the_body() {
        use super::NodeChange as C;
        let fill = |rgba| Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: Paint::Solid { rgba },
        };
        let original = Shape {
            kind: Kind::Ellipse,
            fills: vec![fill(0x11223380), fill(0xaabb33ff)],
            ..Shape::default()
        };
        assert!(original.change_from(&original).is_empty());
        type Edit = fn(&mut Shape);
        let cases: [(Edit, NodeChange); 16] = [
            (
                |s| s.fills[1].paint = Paint::Solid { rgba: 0xffaa33ff },
                C::BODY,
            ),
            (|s| s.fills.swap(0, 1), C::BODY),
            (|s| s.strokes.clear(), C::NONE),
            (|s| s.x = 4., C::PLACEMENT),
            (|s| s.rotation = 4., C::PLACEMENT),
            (|s| s.flip_horizontal = true, C::PLACEMENT),
            (|s| s.w = 4., C::PLACEMENT | C::BODY),
            (|s| s.opacity = 0.5, C::SCOPE),
            (|s| s.clip_content = true, C::SCOPE),
            (|s| s.component_set = true, C::SCOPE | C::BODY),
            (|s| s.component_variant = true, C::RESTRUCTURE),
            (|s| s.corner_radius[0] = 4., C::SCOPE | C::BODY),
            (|s| s.visible = false, C::VISIBILITY),
            (|s| s.parent = 9, C::HIERARCHY),
            (|s| s.kind = Kind::Instance, C::BODY | C::RESTRUCTURE),
            (|s| s.instance_variant = Some(3), C::BODY | C::RESTRUCTURE),
        ];
        for (edit, expected) in cases {
            let mut candidate = original.clone();
            edit(&mut candidate);
            assert_eq!(candidate.change_from(&original), expected, "{candidate:?}");
        }
        let mut nan = original.clone();
        nan.y = f32::NAN;
        assert_eq!(
            nan.change_from(&nan),
            C::PLACEMENT,
            "an unequal value is a change"
        );
    }

    #[test]
    fn polygon_and_star_kind_bytes_map_to_their_variants() {
        // Task 4.3: the wire carries polygon=13 / star=14; the reader must map
        // them (never fail-fast as UnknownKind) so their radial parameters can
        // be decoded and rendered by the radial builder.
        assert_eq!(Kind::from_byte(KIND_POLYGON), Some(Kind::Polygon));
        assert_eq!(Kind::from_byte(KIND_STAR), Some(Kind::Star));
        // Sanity: the existing path kind is unchanged.
        assert_eq!(Kind::from_byte(KIND_PATH), Some(Kind::Path));
    }
}
