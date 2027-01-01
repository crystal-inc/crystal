// Tile painting: rasterize one 512² tile's worth of the scene into a Skia
// canvas. This is the testable core of D.5: given a `ShapesPool`, the tile
// grid, and the viewport, it paints the solid rect/frame fills that fall in a
// tile, in the correct world transform, with frame clipping.
//
// COORDINATE MODEL (load-bearing: matches `tiles/grid.rs`, NOT generic Skia):
//   A shape's tile assignment is `floor(world × scale × dpr / TILE_SIZE)` with
//   NO viewport pan (pan-invariance by construction; see grid.rs). Painting a
//   tile therefore maps WORLD content into the tile's own DEVICE cell:
//
//     device = world × scale × dpr           (the "factor" below)
//     tile cell origin = (col, row) × TILE_SIZE   (device space)
//
//   So a tile canvas is set up as:
//     translate(-col·TILE_SIZE, -row·TILE_SIZE) ∘ scale(factor)
//   and shapes are then drawn at their raw world (x, y, w, h). PAN is NOT
//   applied here. It only shifts WHERE a finished tile is blitted on screen
//   (the compose step in `wasm_api`), never a shape's position within a tile.
//   This keeps a cached tile texture valid across pans (Chrome-cc model).
//
// TRANSFORM (hierarchical composition):
//   Transforms compose as `absoluteTransform = parent × relative`. A shape's stored
//   (x, y) is LOCAL: parent-relative, the UNROTATED top-left. Its node-local
//   matrix is built by `render/transform.rs::local_matrix`, whose module header
//   is the single place the factorisation is written out: read it there rather
//   than trusting a copy here (this comment carried a rotation-only version of
//   the formula for a while after `skew` landed).
//   World matrix = product down the ancestor chain (parent_world · local), so
//   a child of a rotated frame ORBITS and rotates with it: its POSITION
//   rotates too, not just its body. Scale through ancestors stays 1 (no scale
//   on the wire yet).
//
// PRESENCE OVERLAY (modifiers):
//   A gesture-in-flight is a per-id overlay (`Modifiers`): translation (drag),
//   box (resize/rotate/scale: replaces x/y/w/h/rotation) and corner radii.
//   `Modifiers::effective_local` merges them onto the base shape (box first,
//   translation added on top); the local matrix + body geometry read those
//   effective values, shifting the node's whole coordinate system:
//   descendants ride along, as before D10.
//
// DRAW ORDER:
//   Shapes are drawn PARENTS-BEFORE-CHILDREN via a roots→children DFS over the
//   pool, restricted to shapes whose device AABB intersects the tile. A frame
//   with `clip_content` pushes a clip: the frame's `geometry::silhouette`
//   (sharp rect / rounded / squircle, rotated with the frame; C.3): that
//   bounds the painting of its subtree; the clip is popped when the DFS
//   leaves the frame. This is the simplest correct ordering: a child whose
//   parent lives in another tile still inherits the parent's clip because we
//   walk the whole relevant subtree per tile, gated by AABB intersection for
//   the actual draw.
//
//   TILE-LOCAL WALK (C.8: formerly the O(pool)-per-tile gap): the recursion is
//   PRUNED to the `relevant` set = `grid.ids_in(tile)` (the candidates whose AABB
//   touches the tile) ∪ all their ANCESTORS. PaintTree prepares only those
//   branches in authored sibling order, so traversal never scans unrelated
//   roots or children. Ancestor inclusion is REQUIRED for correctness: a candidate under a clipping frame
//   whose body lives in another tile must still reach the frame so its clip +
//   world-matrix accumulation apply. A node's own body still DRAWS only when its
//   reach-inflated AABB intersects the tile (the unchanged per-node cull): an
//   ancestor in `relevant` but not itself a candidate pushes its clip/matrix and
//   recurses, but its body is gated as before. `relevant == None` (tests +
//   instance snapshots) walks the full subtree (the pre-C.8 behavior).
//
// PAINT SCOPE (B.3 + B.4): the FULL fill list per shape; every visible fill
// in array order (bottom-to-top, never grouped by blend mode), per-fill blend mode, fill
// geometry from `geometry::silhouette` (rect/rrect/squircle/ellipse/path share
// ONE outline source), node opacity, frame clipping, and the per-effect
// device-size gradient flatten (a gradient collapses to a solid only when the
// shape it fills is a near-dot on screen: `gradient_below_perceptible`,
// computed per shape in the walk; NOT a global zoom flag).
// Then the stroke pass (B.4, `render/strokes.rs`). The canonical order is
// fills then strokes, followed by children
// added after, so the order is fills → strokes → children. A frame's own
// stroke is not clipped by its own child-content clip, so strokes draw before
// the clip is pushed.
// SLICE (B.6) takes a dedicated marker pass instead of fills/strokes; see
// `draw_slice_marker`. No text yet.
//
// EFFECTS (C.1, `render/effects.rs`): drop shadows paint UNDER the body
// (before fills/strokes, in effect-array order; TS parity: applyEffects.ts
// inserts each shadow container before the main graphics) and are LOD-gated
// (`viewport.scale < LOD_SHADOWS` strict → skipped; blur is NOT gated). Layer
// blur wraps the node's WHOLE scope (shadows, body, AND children) in a
// `save_layer` whose paint carries a Gaussian image filter (σ = radius/2).
// BLUR-CHILDREN DECISION: the effect covers the node's entire compositing
// scope, so children and shadows blur with the body. InnerShadow is task C.2;
// BackgroundBlur is post-flip (design doc C.6): both silently skipped.
//
// PAINTED-REACH CULL (C.1 step 1b: the former KNOWN CULLING GAP, now
// closed; arrowheads included): the per-tile AABB cull inflates each shape's
// mapped body rect by `effects::painted_outset` (stroke outset + engine-
// filter write-extent SUMMED per side, then max'd with arrowhead reach); the
// SAME function the tile-INDEXING twin (`engine::tiles::update_subtree_tiles`)
// uses, so a stroke band / shadow / arrowhead overhang both schedules its
// tiles AND paints into them.

use skia_safe::Rect;
use std::collections::HashMap;
#[cfg(test)]
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use crate::delta::generated_layout_v2::{
    INSTANCE_OVERRIDE_CORE_FLAG_BLEND_MODE, INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT,
    INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS, INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING,
    INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT, INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT,
    INSTANCE_OVERRIDE_CORE_FLAG_OPACITY, INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
    INSTANCE_OVERRIDE_CORE_FLAG_WIDTH, INSTANCE_OVERRIDE_CORE_FLAG_X,
    INSTANCE_OVERRIDE_CORE_FLAG_Y, SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS,
    SECTION_BIT_FILLS, SECTION_BIT_IMAGE, SECTION_BIT_PATH, SECTION_BIT_POINTS, SECTION_BIT_RADIAL,
    SECTION_BIT_STROKES, SECTION_BIT_TEXT,
};
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::text::TextLayoutProvider;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{Effect, Fill, Stroke};
use crate::scene::shape::{InstanceNodeOverride, PropValue, Shape};
use crate::scene::shapes_pool::ShapeSource;

mod cull;
mod entry;
mod fills;
mod group;
mod image_resources;
mod occurrence;
mod program_effect;
pub(crate) use image_resources::ImageResourceCursor;
mod component_set;
mod guide_backdrop;
mod slice;
mod telemetry;
mod tree;
mod walk;

#[cfg(test)]
mod lod_fidelity_tests;
#[cfg(test)]
mod tests;

pub(crate) use cull::relevant_from_ids;
pub use cull::relevant_ids_for_tile;
pub use entry::{
    bake_program_effect_content, paint_export_root_slice, paint_export_roots, paint_export_subtree,
    paint_tile, snapshot_variant, try_paint_export_root_slice, try_paint_export_roots,
    try_paint_export_subtree,
};
pub(crate) use entry::{
    paint_region, paint_region_root_slice, paint_viewport, RegionPaintPlan, ViewportPaintPlan,
};

pub(crate) use occurrence::{
    EffectiveOccurrence, EffectiveOccurrenceResources, NestedOccurrenceScope, NestedScopeCursor,
    NestedScopeStep, OccurrenceResolveCursor, OccurrenceResolveStep, OccurrenceResolver,
    OccurrenceScope,
};
pub(crate) use program_effect::{
    bake_density as program_effect_bake_density,
    density_reduction_message as program_effect_density_message,
    effect_content_extent as program_effect_content_extent,
    linear_scale as program_effect_linear_scale, program_effects as program_effects_of,
};
pub use telemetry::{reset_save_layer_count, save_layer_count};
pub use walk::PaintWalkError;

#[cfg(test)]
pub(crate) use entry::try_paint_layer_blur_source;

pub(crate) struct OverridePolicyView<'a> {
    values: &'a [(u32, PropValue)],
}

impl<'a> OverridePolicyView<'a> {
    pub(crate) fn new(values: &'a [(u32, PropValue)]) -> Self {
        Self { values }
    }

    pub(crate) fn resolve_visible(&self, definition: u32) -> Option<bool> {
        self.values.iter().find_map(|(id, value)| match value {
            PropValue::Bool(value) if *id == definition => Some(*value),
            _ => None,
        })
    }

    #[cfg(test)]
    pub(crate) fn resolve_text(&self, definition: u32) -> Option<&'a str> {
        self.values.iter().find_map(|(id, value)| match value {
            PropValue::Text(value) if *id == definition => Some(value.as_str()),
            _ => None,
        })
    }

    pub(crate) fn resolve_swap(&self, definition: u32) -> Option<u32> {
        crate::scene::shape::swap_values(self.values)
            .find_map(|(id, target)| (id == definition).then_some(target))
    }
}

#[derive(Default)]
struct NormalizedOverrideIndex {
    by_source: HashMap<u32, HashMap<Box<[u32]>, usize>>,
    #[cfg(test)]
    lookup_count: AtomicUsize,
}

impl NormalizedOverrideIndex {
    fn build(records: &[InstanceNodeOverride]) -> Self {
        let mut by_source: HashMap<u32, HashMap<Box<[u32]>, usize>> = HashMap::new();
        for (index, record) in records.iter().enumerate() {
            by_source
                .entry(record.source_id)
                .or_default()
                .entry(record.scope.clone().into_boxed_slice())
                .or_insert(index);
        }
        Self {
            by_source,
            #[cfg(test)]
            lookup_count: AtomicUsize::new(0),
        }
    }

    fn find(&self, source_id: u32, scope: &OverrideContext, scope_start: usize) -> Option<usize> {
        #[cfg(test)]
        self.lookup_count.fetch_add(1, Ordering::Relaxed);
        let by_scope = self.by_source.get(&source_id)?;
        let len = scope.scope_depth.checked_sub(scope_start)?;
        if len == 0 {
            return by_scope.get(&[][..]).copied();
        }
        // Materialize a lookup key only when this owner actually overrides the
        // queried source. The active path shares its ancestors instead of
        // storing a full copy of the path at every nested instance.
        let mut suffix = Vec::with_capacity(len);
        let mut cursor = Some(scope);
        while let Some(layer) = cursor.filter(|layer| layer.scope_depth > scope_start) {
            suffix.push(layer.scope_id);
            cursor = layer.parent.as_deref();
        }
        suffix.reverse();
        by_scope.get(suffix.as_slice()).copied()
    }

    #[cfg(test)]
    fn lookup_count(&self) -> usize {
        self.lookup_count.load(Ordering::Relaxed)
    }
}

pub(crate) fn apply_appearance_sections(
    effective: &mut Shape,
    mask: u16,
    fills: &[Fill],
    strokes: &[Stroke],
    effects: &[Effect],
) {
    if mask & SECTION_BIT_FILLS != 0 {
        effective.fills = fills.to_vec();
    }
    if mask & SECTION_BIT_STROKES != 0 {
        effective.strokes = strokes.to_vec();
    }
    if mask & SECTION_BIT_EFFECTS != 0 {
        effective.effects = effects.to_vec();
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum ComponentValuesSource {
    Shape(u32),
    Record { owner: u32, index: usize },
}

impl ComponentValuesSource {
    pub(crate) fn text_source(self) -> crate::render::text::OccurrenceComponentValuesSource {
        match self {
            Self::Shape(owner) => {
                crate::render::text::OccurrenceComponentValuesSource::Shape { owner }
            }
            Self::Record { owner, index } => {
                crate::render::text::OccurrenceComponentValuesSource::Record {
                    owner,
                    record: u32::try_from(index).unwrap_or(u32::MAX),
                }
            }
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct ComponentValueBinding<'a> {
    pub(crate) source: ComponentValuesSource,
    pub(crate) values: &'a [(u32, PropValue)],
}

#[derive(Clone, Copy)]
pub(crate) struct OverrideRecordLayer<'a> {
    pub(crate) owner: u32,
    pub(crate) index: usize,
    pub(crate) record: &'a InstanceNodeOverride,
}

pub(crate) struct OverrideReduction<'a> {
    pub(crate) shape: Option<Shape>,
    pub(crate) values: ComponentValueBinding<'a>,
    pub(crate) normalized_text_source: Option<crate::render::text::OccurrenceTextSource>,
}

impl<'a> OverrideReduction<'a> {
    pub(crate) fn apply_normalized(
        &mut self,
        base: Option<&Shape>,
        layer: OverrideRecordLayer<'a>,
        clone_component_values: bool,
    ) {
        if let Some(base) = base {
            let effective = self.shape.get_or_insert_with(|| base.clone());
            if clone_component_values {
                apply_normalized_record(effective, layer.record);
            } else {
                apply_normalized_record_without_component_values(effective, layer.record);
            }
        }
        if layer.record.section_mask & SECTION_BIT_COMPONENT_PROPS != 0 {
            self.values = ComponentValueBinding {
                source: ComponentValuesSource::Record {
                    owner: layer.owner,
                    index: layer.index,
                },
                values: layer.record.component_props.as_deref().unwrap_or(&[]),
            };
        }
        if layer.record.section_mask & SECTION_BIT_TEXT != 0 && layer.record.text.is_some() {
            self.normalized_text_source =
                Some(crate::render::text::OccurrenceTextSource::Normalized {
                    owner: layer.owner,
                    record: u32::try_from(layer.index).unwrap_or(u32::MAX),
                });
        }
    }

    pub(crate) fn apply_body(&mut self, base: Option<&Shape>, record: &InstanceNodeOverride) {
        let body_core_mask = INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT
            | INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS
            | INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING;
        let body_section_mask = SECTION_BIT_FILLS | SECTION_BIT_STROKES | SECTION_BIT_EFFECTS;
        if record.core_mask & body_core_mask == 0 && record.section_mask & body_section_mask == 0 {
            return;
        }
        if let Some(base) = base {
            apply_instance_body_record(self.shape.get_or_insert_with(|| base.clone()), record);
        }
    }

    pub(crate) fn apply_appearance(
        &mut self,
        base: Option<&Shape>,
        mask: u16,
        fills: &[Fill],
        strokes: &[Stroke],
        effects: &[Effect],
    ) {
        if let Some(base) = base {
            apply_appearance_sections(
                self.shape.get_or_insert_with(|| base.clone()),
                mask,
                fills,
                strokes,
                effects,
            );
        }
    }
}

pub(crate) trait OrderedOverrideLayerAdapter<'a> {
    type Error;

    fn initial_values(&self) -> ComponentValueBinding<'a>;
    fn apply_inherited(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'a>,
    ) -> Result<(), Self::Error>;
    fn apply_body(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'a>,
    ) -> Result<(), Self::Error>;
    fn apply_appearance(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'a>,
    ) -> Result<(), Self::Error>;
    fn apply_current(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'a>,
    ) -> Result<(), Self::Error>;
}

/// What decides how one occurrence looks, from the innermost instance outward:
/// the instance's own appearance on its variant root, the record it keeps for
/// the layer, then the records of the instances around it, nearest first. Each
/// changes what the ones before it left, so the outermost wins per property.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum OrderedOverridePhase {
    Appearance,
    Current,
    Inherited,
    Body,
}

impl OrderedOverridePhase {
    pub(crate) const ALL: [Self; 4] =
        [Self::Appearance, Self::Current, Self::Inherited, Self::Body];
}

pub(crate) fn reduce_ordered_override_layers<'a, A: OrderedOverrideLayerAdapter<'a>>(
    base: Option<&Shape>,
    adapter: &mut A,
) -> Result<OverrideReduction<'a>, A::Error> {
    let mut reduction = OverrideReduction {
        shape: None,
        values: adapter.initial_values(),
        normalized_text_source: None,
    };
    for phase in OrderedOverridePhase::ALL {
        match phase {
            OrderedOverridePhase::Appearance => adapter.apply_appearance(base, &mut reduction)?,
            OrderedOverridePhase::Current => adapter.apply_current(base, &mut reduction)?,
            OrderedOverridePhase::Inherited => adapter.apply_inherited(base, &mut reduction)?,
            OrderedOverridePhase::Body => adapter.apply_body(base, &mut reduction)?,
        }
    }
    Ok(reduction)
}

pub(crate) struct OccurrenceTextSelection<'a> {
    pub(crate) source: crate::render::text::OccurrenceTextSource,
    pub(crate) component_text: Option<&'a str>,
}

pub(crate) fn occurrence_text_source(
    node: u32,
    definition: Option<u32>,
    normalized: Option<crate::render::text::OccurrenceTextSource>,
    values: ComponentValuesSource,
    has_component_text: bool,
) -> crate::render::text::OccurrenceTextSource {
    normalized.unwrap_or_else(|| match (definition, has_component_text) {
        (Some(definition), true) => crate::render::text::OccurrenceTextSource::Component {
            values: values.text_source(),
            definition,
        },
        _ => crate::render::text::OccurrenceTextSource::Base { node },
    })
}

pub(crate) fn select_occurrence_text_source<'a>(
    node: u32,
    definition: Option<u32>,
    normalized: Option<crate::render::text::OccurrenceTextSource>,
    values: ComponentValueBinding<'a>,
) -> OccurrenceTextSelection<'a> {
    if let Some(source) = normalized {
        return OccurrenceTextSelection {
            source,
            component_text: None,
        };
    }
    if let Some((definition, value)) = definition.and_then(|definition| {
        values
            .values
            .iter()
            .find_map(|(candidate, value)| match value {
                PropValue::Text(value) if *candidate == definition => {
                    Some((definition, value.as_str()))
                }
                _ => None,
            })
    }) {
        return OccurrenceTextSelection {
            source: occurrence_text_source(node, Some(definition), None, values.source, true),
            component_text: Some(value),
        };
    }
    OccurrenceTextSelection {
        source: occurrence_text_source(node, definition, None, values.source, false),
        component_text: None,
    }
}

/// B.1a: the per-instance component-property OVERRIDE LENS threaded through an
/// instance's variant subtree (both the inline paint in `walk::paint_subtree` and
/// the offscreen `snapshot_variant` bake). It borrows the instance's
/// `componentProperties` values; the paint walk consults it at EVERY node to
/// resolve that node's `componentPropertyRefs.visible` (slot 0): the ONLY ref
/// resolved in B.1a (characters / mainComponent decode for CP-D / CP-E).
///
/// READ-ONLY OVER THE SCENE (the load-bearing invariant): this is a paint-time
/// lens, never a materialized override-applied clone. Nothing here mutates the
/// mirror, so the "render-core never mutates the scene" rule holds by construction.
#[derive(Clone)]
pub struct OverrideContext<'a> {
    owner: u32,
    values_source: ComponentValuesSource,
    values: &'a [(u32, PropValue)],
    appearance: Option<InstanceAppearanceOverride<'a>>,
    normalized: &'a [InstanceNodeOverride],
    normalized_index: Arc<NormalizedOverrideIndex>,
    parent: Option<Arc<OverrideContext<'a>>>,
    inherited_root: Option<(u32, u32)>,
    normalized_parent: Option<Arc<OverrideContext<'a>>>,
    scope_id: u32,
    scope_depth: usize,
}

#[derive(Clone, Copy)]
struct InstanceAppearanceOverride<'a> {
    root_id: u32,
    mask: u16,
    fills: &'a [Fill],
    strokes: &'a [Stroke],
    effects: &'a [Effect],
}

struct BorrowedOverrideLayers<'context, 'scene> {
    context: &'context OverrideContext<'scene>,
    id: u32,
}

/// The paragraph this occurrence actually draws. Bounds, filter inputs and
/// glyph drawing must use the same fallback while an override layout is pending.
fn occurrence_paragraph<'a>(
    pool: &dyn ShapeSource,
    layouts: &'a dyn TextLayoutProvider,
    overrides: Option<&OverrideContext>,
    shape: &Shape,
    size: (f32, f32),
) -> Option<&'a crate::render::text::CachedText> {
    overrides
        .and_then(|lens| {
            let definition = shape.component_prop_refs.and_then(|refs| refs[1]);
            let key = crate::render::text::OccurrenceTextLayoutKey::for_occurrence(
                pool,
                shape.id,
                lens.text_source(shape.id, definition),
                shape.text.as_ref()?,
                size,
                crate::render::text::text_stroke(&shape.strokes),
            );
            layouts.layout_override(shape.id, key)
        })
        .or_else(|| layouts.layout(shape.id))
}

impl<'a> OverrideContext<'a> {
    /// The program wire ids this lens's override records (and every enclosing
    /// lens's) paint with: what makes an occurrence's content live beyond
    /// its source.
    pub(crate) fn program_wire_ids(&self) -> Vec<u32> {
        let mut out = Vec::new();
        let mut current = Some(self);
        while let Some(context) = current {
            for record in context.normalized {
                for fill in &record.fills {
                    if let crate::scene::paint_data::Paint::Program { wire_id, .. } = &fill.paint {
                        out.push(*wire_id);
                    }
                }
                out.extend(
                    record
                        .effects
                        .iter()
                        .filter_map(|e| e.program.as_ref().map(|p| p.wire_id)),
                );
            }
            current = context.parent.as_deref();
        }
        out
    }

    /// Which occurrence this lens paints: its instance and every enclosing one,
    /// hashed. Two occurrences of one source node differ here even when their
    /// variant is the same.
    pub(crate) fn occurrence_key(&self) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        let mut current = Some(self);
        while let Some(context) = current {
            context.owner.hash(&mut hasher);
            current = context.parent.as_deref();
        }
        // 0 is "no lens"; a real occurrence never answers it.
        hasher.finish().max(1)
    }

    /// Wrap an instance's `componentProperties` values as an override lens.
    pub fn new(values: &'a [(u32, PropValue)]) -> Self {
        Self::from_parts(0, values, &[])
    }

    pub(crate) fn from_parts(
        owner: u32,
        values: &'a [(u32, PropValue)],
        normalized: &'a [InstanceNodeOverride],
    ) -> Self {
        Self {
            owner,
            values_source: ComponentValuesSource::Shape(owner),
            values,
            appearance: None,
            normalized,
            normalized_index: Arc::new(NormalizedOverrideIndex::build(normalized)),
            parent: None,
            inherited_root: None,
            normalized_parent: None,
            scope_id: 0,
            scope_depth: 0,
        }
    }

    /// Build the complete paint-time lens for one instance. Component-property
    /// values continue to affect bound descendants; appearance collections
    /// affect only the resolved variant root. `None` keeps the no-override fast
    /// path allocation-free.
    pub fn for_instance(instance: &'a Shape, root_id: u32) -> Option<Self> {
        let values = instance.component_props.as_deref().unwrap_or(&[]);
        let mask = instance.instance_appearance_overrides;
        let normalized = instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        if values.is_empty() && mask == 0 && normalized.is_empty() {
            return None;
        }
        Some(Self {
            owner: instance.id,
            values_source: ComponentValuesSource::Shape(instance.id),
            values,
            appearance: (mask != 0).then_some(InstanceAppearanceOverride {
                root_id,
                mask,
                fills: &instance.fills,
                strokes: &instance.strokes,
                effects: &instance.effects,
            }),
            normalized,
            normalized_index: Arc::new(NormalizedOverrideIndex::build(normalized)),
            parent: None,
            inherited_root: None,
            normalized_parent: None,
            scope_id: 0,
            scope_depth: 0,
        })
    }

    #[cfg(test)]
    fn for_nested_instance(
        instance: &'a Shape,
        appearance_source: &'a Shape,
        source_id: u32,
        root_id: u32,
        parent: Option<&OverrideContext<'a>>,
    ) -> Option<Self> {
        Self::nested(
            instance,
            appearance_source,
            source_id,
            root_id,
            parent.cloned().map(Arc::new),
        )
    }

    fn nested(
        instance: &'a Shape,
        appearance_source: &'a Shape,
        source_id: u32,
        root_id: u32,
        parent: Option<Arc<OverrideContext<'a>>>,
    ) -> Option<Self> {
        let set_around = parent
            .as_deref()
            .and_then(|context| context.record_values_for(source_id));
        let (values, values_source) = match set_around {
            Some(binding) => (binding.values, binding.source),
            None => (
                instance.component_props.as_deref().unwrap_or(&[]),
                ComponentValuesSource::Shape(instance.id),
            ),
        };
        let mask = appearance_source.instance_appearance_overrides;
        let normalized = instance
            .instance_overrides
            .as_ref()
            .map(|overrides| overrides.records.as_slice())
            .unwrap_or(&[]);
        if values.is_empty() && mask == 0 && normalized.is_empty() && parent.is_none() {
            return None;
        }
        let scope_depth = parent.as_ref().map_or(1, |lens| lens.scope_depth + 1);
        let normalized_parent = parent.as_ref().and_then(|lens| {
            if lens.normalized.is_empty() {
                lens.normalized_parent.clone()
            } else {
                Some(lens.clone())
            }
        });
        Some(Self {
            owner: instance.id,
            values_source,
            values,
            appearance: (mask != 0).then_some(InstanceAppearanceOverride {
                root_id,
                mask,
                fills: &appearance_source.fills,
                strokes: &appearance_source.strokes,
                effects: &appearance_source.effects,
            }),
            normalized,
            normalized_index: Arc::new(NormalizedOverrideIndex::build(normalized)),
            inherited_root: parent.as_ref().map(|_| (source_id, root_id)),
            parent,
            normalized_parent,
            scope_id: source_id,
            scope_depth,
        })
    }

    fn can_change_variant_contents(&self) -> bool {
        !self.values.is_empty() || !self.normalized.is_empty() || self.normalized_parent.is_some()
    }

    /// The property values a record sets on the nested instance `id`. `None`
    /// leaves the instance its own: this lens's values belong to its component.
    fn record_values_for(&self, id: u32) -> Option<ComponentValueBinding<'a>> {
        let mut adapter = BorrowedOverrideLayers { context: self, id };
        let values = match reduce_ordered_override_layers(None, &mut adapter) {
            Ok(reduction) => reduction.values,
            Err(never) => match never {},
        };
        (values.source != self.values_source).then_some(values)
    }

    /// Return the effective source shape when this lens carries values for it.
    /// The shared source remains immutable and only the one shape currently
    /// visited by the paint walk is cloned.
    pub(crate) fn apply_shape(&self, id: u32, base: &Shape) -> Option<Shape> {
        let mut adapter = BorrowedOverrideLayers { context: self, id };
        match reduce_ordered_override_layers(Some(base), &mut adapter) {
            Ok(reduction) => reduction.shape,
            Err(never) => match never {},
        }
    }

    fn visit_normalized_chain(
        &self,
        id: u32,
        current_scope: &OverrideContext,
        visit: &mut impl FnMut(OverrideRecordLayer<'a>),
    ) {
        // The nearest instance applies first and the outermost last.
        let mut context = Some(self);
        while let Some(layer) = context {
            if let Some((index, record)) = layer.normalized_record_with_index(id, current_scope) {
                visit(OverrideRecordLayer {
                    owner: layer.owner,
                    index,
                    record,
                });
            }
            context = layer.normalized_parent.as_deref();
        }
    }

    fn normalized_record_with_index(
        &self,
        id: u32,
        current_scope: &OverrideContext,
    ) -> Option<(usize, &'a InstanceNodeOverride)> {
        let index = self
            .normalized_index
            .find(id, current_scope, self.scope_depth)?;
        Some((index, self.normalized.get(index)?))
    }

    #[cfg(test)]
    fn normalized_lookup_count(&self) -> usize {
        self.normalized_index.lookup_count()
    }

    /// This instance's EFFECTIVE value for a `visible` def bound by a variant-child,
    /// as a tri-state: `Some(true)` / `Some(false)` when the instance carries an
    /// explicit BOOLEAN for `def_id`, `None` otherwise. The paint walk uses it
    /// BIDIRECTIONALLY; the override WINS over the child's own wire flag in both
    /// directions: an explicit `true` SHOWS a default-hidden child (wire
    /// `visible == false`, the CP-C-resolved default), a `false` HIDES a
    /// default-shown one. `None` means the instance didn't override this property
    /// (the child keeps its own wire `visible`) OR the value isn't a boolean
    /// (defensive: only `boolean` defs drive `visible`); the caller falls back to
    /// `s.visible` in that case, so ordinary/un-overridden nodes are unchanged.
    pub(crate) fn resolve_visible(&self, def_id: u32) -> Option<bool> {
        OverridePolicyView::new(self.values).resolve_visible(def_id)
    }

    /// Resolve one already-normalized shape's effective visibility through this
    /// instance's component-property lens. Keeping the fallback here ensures
    /// paint and export preparation cannot drift on dangling or non-boolean refs.
    pub(crate) fn resolve_shape_visible(&self, shape: &Shape) -> bool {
        shape
            .component_prop_refs
            .and_then(|refs| refs[0])
            .and_then(|definition| self.resolve_visible(definition))
            .unwrap_or(shape.visible)
    }

    /// CP-D: TEXT (characters). Resolve the override STRING a variant-child's
    /// `characters` ref (`char_def`) selects in THIS instance's values. Returns
    /// `Some(&str)` ONLY when the instance carries an explicit `PropValue::Text`
    /// for `char_def`: a MISSING value (the instance didn't override this text
    /// property) yields `None`, so the text node keeps its OWN wire content (the
    /// variant's base string). A non-text value never overrides (defensive: only
    /// `text` defs drive `characters`). This is the text twin of `resolve_visible`
    /// / `resolve_swap`: a lens over the same values, never a materialized clone;
    /// the paint walk re-lays-out the returned string in the node's base style
    /// instead of mutating the mirror.
    #[cfg(test)]
    pub(crate) fn resolve_text(&self, char_def: u32) -> Option<&str> {
        OverridePolicyView::new(self.values).resolve_text(char_def)
    }

    pub(crate) fn text_source(
        &self,
        id: u32,
        definition: Option<u32>,
    ) -> crate::render::text::OccurrenceTextSource {
        let mut adapter = BorrowedOverrideLayers { context: self, id };
        let reduction = match reduce_ordered_override_layers(None, &mut adapter) {
            Ok(reduction) => reduction,
            Err(never) => match never {},
        };
        select_occurrence_text_source(
            id,
            definition,
            reduction.normalized_text_source,
            ComponentValueBinding {
                source: self.values_source,
                values: self.values,
            },
        )
        .source
    }

    /// CP-E: INSTANCE-SWAP. Resolve the target variant a nested instance's
    /// `mainComponent` ref (`swap_def`) selects in THIS instance's values. The
    /// wire carries an instanceSwap value as `Ref(target)` where `target` is the
    /// engine-resolved DEFAULT variant of the chosen componentSet: the serializer
    /// resolves set → defaultVariant exactly as it resolves an instance's own
    /// `variantId`, so render-core stays read-only and never has to
    /// understand "default variant of a set". Returns `None` when the instance
    /// didn't override this swap (keep the nested instance's own variant), the
    /// value isn't a ref, or the target is unresolvable (`0`), so an un-swapped
    /// nested instance renders UNCHANGED. This is the swap twin of
    /// `resolve_visible`: a lens over the same values, never a materialized clone.
    pub(crate) fn resolve_swap(&self, swap_def: u32) -> Option<u32> {
        OverridePolicyView::new(self.values).resolve_swap(swap_def)
    }
}

impl<'context, 'scene> OrderedOverrideLayerAdapter<'scene>
    for BorrowedOverrideLayers<'context, 'scene>
{
    type Error = std::convert::Infallible;

    fn initial_values(&self) -> ComponentValueBinding<'scene> {
        ComponentValueBinding {
            source: self.context.values_source,
            values: self.context.values,
        }
    }

    fn apply_inherited(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'scene>,
    ) -> Result<(), Self::Error> {
        if let Some(parent) = self.context.normalized_parent.as_deref() {
            parent.visit_normalized_chain(self.id, self.context, &mut |layer| {
                reduction.apply_normalized(base, layer, true);
            });
        }
        Ok(())
    }

    fn apply_body(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'scene>,
    ) -> Result<(), Self::Error> {
        if let (Some(parent), Some((source_id, root_id))) =
            (self.context.parent.as_deref(), self.context.inherited_root)
        {
            if self.id == root_id {
                parent.visit_normalized_chain(source_id, parent, &mut |layer| {
                    reduction.apply_body(base, layer.record);
                });
            }
        }
        Ok(())
    }

    fn apply_appearance(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'scene>,
    ) -> Result<(), Self::Error> {
        if let Some(appearance) = self
            .context
            .appearance
            .filter(|appearance| self.id == appearance.root_id)
        {
            reduction.apply_appearance(
                base,
                appearance.mask,
                appearance.fills,
                appearance.strokes,
                appearance.effects,
            );
        }
        Ok(())
    }

    fn apply_current(
        &mut self,
        base: Option<&Shape>,
        reduction: &mut OverrideReduction<'scene>,
    ) -> Result<(), Self::Error> {
        if let Some((index, record)) = self
            .context
            .normalized_record_with_index(self.id, self.context)
        {
            reduction.apply_normalized(
                base,
                OverrideRecordLayer {
                    owner: self.context.owner,
                    index,
                    record,
                },
                true,
            );
        }
        Ok(())
    }
}

pub(crate) fn apply_normalized_record(effective: &mut Shape, override_: &InstanceNodeOverride) {
    apply_normalized_record_impl(effective, override_, true);
}

pub(crate) fn apply_normalized_record_without_component_values(
    effective: &mut Shape,
    override_: &InstanceNodeOverride,
) {
    apply_normalized_record_impl(effective, override_, false);
}

/// What a record says about visibility. An occurrence's explicit value decides
/// over the component property its layer is bound to, so it unbinds the layer;
/// a later record that carries the same references leaves it unbound.
pub(crate) fn apply_record_visibility(
    record: &InstanceNodeOverride,
    visible: &mut bool,
    refs: &mut Option<[Option<u32>; 3]>,
) {
    if record.section_mask & SECTION_BIT_COMPONENT_PROPS != 0 {
        let unbound = refs.is_some_and(|refs| refs[0].is_none());
        *refs = record.component_prop_refs;
        if let Some(refs) = refs.as_mut().filter(|_| unbound) {
            refs[0] = None;
        }
    }
    if record.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE != 0 {
        *visible = record.visible;
        if let Some(refs) = refs.as_mut() {
            refs[0] = None;
        }
    }
}

fn apply_normalized_record_impl(
    effective: &mut Shape,
    override_: &InstanceNodeOverride,
    clone_component_values: bool,
) {
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_OPACITY != 0 {
        effective.opacity = override_.opacity;
    }
    apply_record_visibility(
        override_,
        &mut effective.visible,
        &mut effective.component_prop_refs,
    );
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT != 0 {
        effective.clip_content = override_.clip_content;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_BLEND_MODE != 0 {
        effective.blend_mode = override_.blend_mode;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT != 0 {
        effective.instance_variant = override_.instance_variant;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS != 0 {
        effective.corner_radius = override_.corner_radius;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING != 0 {
        effective.corner_smoothing = override_.corner_smoothing;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_WIDTH != 0 {
        effective.w = override_.width;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT != 0 {
        effective.h = override_.height;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_X != 0 {
        effective.x = override_.x;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_Y != 0 {
        effective.y = override_.y;
    }
    if override_.section_mask & SECTION_BIT_FILLS != 0 {
        effective.fills = override_.fills.clone();
    }
    if override_.section_mask & SECTION_BIT_STROKES != 0 {
        effective.strokes = override_.strokes.clone();
    }
    if override_.section_mask & SECTION_BIT_EFFECTS != 0 {
        effective.effects = override_.effects.clone();
    }
    if override_.section_mask & SECTION_BIT_POINTS != 0 {
        effective.points = override_.points.clone();
    }
    if override_.section_mask & SECTION_BIT_PATH != 0 {
        effective.path = override_.path.clone();
    }
    if override_.section_mask & SECTION_BIT_IMAGE != 0 {
        effective.image = override_.image;
    }
    if override_.section_mask & SECTION_BIT_TEXT != 0 {
        effective.text = override_.text.clone();
    }
    if clone_component_values && override_.section_mask & SECTION_BIT_COMPONENT_PROPS != 0 {
        effective.component_props = override_.component_props.clone();
    }
    if override_.section_mask & SECTION_BIT_RADIAL != 0 {
        effective.radial = override_.radial;
    }
}

pub(crate) fn apply_instance_body_record(effective: &mut Shape, override_: &InstanceNodeOverride) {
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT != 0 {
        effective.clip_content = override_.clip_content;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS != 0 {
        effective.corner_radius = override_.corner_radius;
    }
    if override_.core_mask & INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING != 0 {
        effective.corner_smoothing = override_.corner_smoothing;
    }
    if override_.section_mask & SECTION_BIT_FILLS != 0 {
        effective.fills = override_.fills.clone();
    }
    if override_.section_mask & SECTION_BIT_STROKES != 0 {
        effective.strokes = override_.strokes.clone();
    }
    if override_.section_mask & SECTION_BIT_EFFECTS != 0 {
        effective.effects = override_.effects.clone();
    }
}

/// Read-only inputs shared by every node of one tile's paint walk (bundled so
/// the recursion's signature stays within clippy's argument budget).
#[derive(Clone, Copy)]
struct PaintPass<'a> {
    /// Only the direct screen pass borrows animated source geometry.
    scene_reveals: Option<&'a SceneRevealPlan>,
    pool: &'a dyn ShapeSource,
    modifiers: &'a Modifiers,
    /// The tile's world-space cell, for AABB culling.
    tile_world: Rect,
    /// The world→device factor (`viewport.scale × dpr`): the SAME factor the
    /// tile grid + `world_to_device` use. Drives the 8c.2 sub-pixel leaf skip
    /// (`is_subpixel_leaf`): a leaf whose painted footprint × factor is below one
    /// device pixel is skipped before the recursion reaches it. A snapshot passes
    /// its bake factor (full detail: the bake factor keeps every variant glyph
    /// above 1 px), so the skip stays scale-correct there too.
    factor: f32,
    /// Tile interiors can obtain a separate input halo for one layer blur.
    /// A captured source, a viewport replay or an export cannot detach again.
    isolate_wide_blurs: bool,
    /// In-place σ CAP in LOCAL units (Penpot's `EFFECT_BLEED_PX` model): the
    /// bleed margin bounds how far a layer blur may SAMPLE past the tile edge,
    /// so a σ whose 3σ write extent exceeds the largest bucket would SEAM at
    /// the boundary (each side of the edge misses different out-of-margin
    /// content). Capping σ to margin/3 trades a slightly tighter, but
    /// CONTINUOUS, blur for that discontinuity. `f32::INFINITY` off the tile
    /// path (variant snapshots bake the whole padded subtree; the direct
    /// bucket-0 path needs no surrounding image samples). Geometric fill-mask
    /// blurs do not consume this cap: they evaluate their own source contour.
    blur_sigma_cap: f32,
    /// LOD shadows flag (HELD, same model: `LodFlags::show_shadows`,
    /// `scale >= LOD_SHADOWS` with hysteresis): drop/inner shadows are SKIPPED
    /// when off. Layer blur is NOT gated. It changes the shape's own appearance
    /// materially, so it remains enabled independently of the shadow LOD.
    show_shadows: bool,
    /// The viewport zoom factor WITHOUT dpr: the slice marker pass divides
    /// its SCREEN-pixel (CSS px) constants by this to get world units, so the
    /// dashed outline stays screen-stable across zoom and reads the same
    /// logical size on any dpr. B.6.
    screen_scale: f32,
    /// Slice markers paint on canvas but not in exported assets.
    paint_slice_guides: bool,
    /// Component Set outlines belong to authored canvas nodes, not instances
    /// of their containing component or exported assets.
    paint_component_set_outlines: bool,
    /// Marks a procedural effect's baked input when it receives a wrapper.
    component_set_outline_trace: Option<&'a std::cell::Cell<bool>>,
    guide_backdrop: Option<&'a guide_backdrop::GuideBackdrop<'a>>,
    backdrop_capture: Option<&'a guide_backdrop::BackdropCapture<'a>>,
    /// Decoded image assets, keyed by interned asset id (C.5). A `Kind::Image`
    /// node resolves its `ImageRef.asset_id` here; a miss (no asset registered
    /// yet, or a decode failure) paints the gray placeholder. The `wasm_api`
    /// asset channel owns the store + the decode-on-first-paint pre-pass and
    /// passes a read-only provider in; tests pass an `EmptyImageProvider`.
    images: &'a dyn ImageProvider,
    /// Rendered variant snapshots, keyed by interned variant id (C.7). A
    /// `Kind::Instance` node resolves its `instance_variant` here; a miss (no
    /// snapshot baked yet, or a missing/unresolvable variant) paints nothing.
    /// The `wasm_api` layer owns the `InstanceCache` + snapshot pre-pass and
    /// passes a read-only provider in; tests pass an `EmptyInstanceProvider`.
    instances: &'a dyn InstanceProvider,
    /// Ordered tile-local hierarchy of candidates and their ancestors.
    /// DFS visits only the prepared child lists, in authored paint order.
    /// `None` disables the prune (the
    /// full-subtree walk): instance snapshots want the whole variant, and the
    /// unit tests have no grid. The per-node DRAW gate (reach-inflated AABB ∩
    /// tile) is UNCHANGED regardless, pruning only skips recursion.
    relevant: Option<&'a tree::PaintTree>,
    /// PER-NODE LAID-OUT TEXT (B.1). A `Kind::Text` node resolves its CachedText
    /// here; a miss (not yet laid out / greeked) paints nothing. The layout
    /// itself runs ONCE in the `wasm_api` render PRE-PASS: `paint_text` NEVER
    /// lays out, it only blits the cached paragraphs (the speed mechanism).
    text_layout: &'a dyn TextLayoutProvider,
    /// Agent-written program fills (P3): a fill whose paint is a program asks
    /// this for its node-local shader. `NoPrograms` draws none.
    programs: &'a dyn crate::render::programs::ProgramProvider,
    /// PATH GEOMETRY LOD (8c.3): the held zoom-band doubled-area threshold for
    /// Visvalingam-Whyatt path simplification. A `Kind::Path` node's FILL
    /// silhouette drops every precomputed-weight vertex below this cutoff (pure
    /// O(n) filter over the cached weights), so a >100-vertex pen-drawn path
    /// tessellates fewer segments when zoomed far enough out that the dropped
    /// detail is sub-pixel. `0.0` (the normal-zoom / golden value) is the identity:
    /// no vertex is dropped, so the painted path is byte-identical to the full
    /// one. Held with hysteresis in `render()` (mirrors the other LOD flags), so a
    /// scale jittering at a band edge doesn't pop vertices in/out. Consumed ONLY by
    /// the fill silhouette: strokes/clips/shadows/snapshots keep the EXACT contour.
    path_simplify_area: f32,
    /// INTERACTION FAST-MODE (B1). `true` while a pan/zoom/drag is in flight.
    /// It only disables edge anti-aliasing on fills, strokes, and slice guides;
    /// effects and group-composition layers still paint into the cached tile.
    /// Omitting an effect here would leave an effect-less tile visible until a
    /// later full-fidelity bake. Snapshot bakes always pass `false`.
    fast_mode: bool,
    /// B.1a: the ACTIVE per-instance component-property override lens, or `None`
    /// outside an instance's variant subtree. Set at exactly two entry points:
    /// (a) the INLINE-instance branch in `paint_subtree` (built from the instance's
    /// `component_props`), and (b) the `snapshot_variant` bake (built from a group's
    /// representative instance). It is threaded DOWN to children via `..*pass`, so a
    /// variant-child anywhere in the subtree resolves its `visible` ref against the
    /// instance's values. `None` for ordinary tile content (no instance in scope).
    overrides: Option<&'a OverrideContext<'a>>,
    /// The node whose subtree this pass bakes for its program effects
    /// (`program_effect`), or `None`. That node paints as the effects' input:
    /// without its own opacity, blend and program effects, which apply to the
    /// output instead.
    program_content_root: Option<u32>,
}

impl PaintPass<'_> {
    /// Which edges this pass draws anti-aliased (see `EdgeAntiAlias`).
    fn edges(&self) -> crate::render::lod::EdgeAntiAlias {
        crate::render::lod::EdgeAntiAlias::for_pass(self.fast_mode, self.factor)
    }
}

mod filtered;

pub(crate) use entry::paint_region_root_slice_with_effects;

#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod filtered_tests_metal;

#[cfg(test)]
mod retained_tests;

mod retained;
mod reveal;
pub(crate) use reveal::SceneRevealPlan;

#[cfg(test)]
pub(crate) use entry::paint_viewport_oracle;
#[cfg(test)]
pub(crate) use retained::{retained_counts_for_test, RetainedCounts};
