//! The per-node recursive paint walk (`paint_subtree`): one `save()`+`concat`
//! per node, body → children → over-body effects, group-opacity/blend isolation,
//! clipping, the tile-local prune + sub-pixel skip. The hot core of the tile
//! raster; never inlined (large recursive fn).

use std::collections::HashSet;
use std::sync::Arc;

use skia_safe::{Canvas, Matrix, Paint, Rect};

use crate::render::effects::{
    draw_effects_at, fused_leaf_blur_sigma, push_effect_layers_at, EffectScope,
};
use crate::render::geometry::{silhouette, silhouette_min_thickness};
use crate::render::images::{draw_image, ImageDraw};
use crate::render::instances::{draw_instance, exact_copy, subtree_painted_outset_per_side};
use crate::render::paints::apply_user_blend;
use crate::render::strokes::draw_shape_strokes;
use crate::render::text::{paint_text, paint_text_shadows, text_vertical_offset};
use crate::render::transform::{instance_source_pose_base_matrix, local_matrix};
use crate::scene::component_set::has_wrapper;
use crate::scene::paint_data::BlendMode;
use crate::scene::shape::{Kind, Shape};

use super::component_set::draw_component_set_outline;
use super::cull::{gradient_below_perceptible, is_subpixel_leaf, rects_touch, shadow_perceptible};
use super::fills::draw_shape_fills;
use super::group::{effective_drawables, WithSubstitutedShape};
use super::slice::draw_slice_marker;
use super::telemetry::{bump_paint_kind, bump_save_layer_count, tracked_save_layer};
use super::{OverrideContext, PaintPass};

const LINEAR_CYCLE_GUARD_DEPTH: usize = 32;

/// Path-local cycle guard optimized for ordinary shallow documents. A linear
/// stack avoids two hash-table mutations per painted node at normal depths; a
/// hash set takes over beyond 32 ancestors so a valid deeply nested document
/// never degrades to quadratic cycle checks.
#[derive(Default)]
pub(super) struct ActivePath {
    stack: Vec<u32>,
    deep: HashSet<u32>,
    layers: Vec<usize>,
}

impl ActivePath {
    pub(super) fn ids(&self) -> &[u32] {
        &self.stack
    }

    pub(super) fn layer_depth(&self) -> usize {
        self.layers.last().copied().unwrap_or_default()
    }

    pub(super) fn enter(&mut self, id: u32) -> bool {
        if self.stack.len() < LINEAR_CYCLE_GUARD_DEPTH {
            if self.stack.contains(&id) {
                return false;
            }
        } else {
            if self.stack.len() == LINEAR_CYCLE_GUARD_DEPTH {
                self.deep.clear();
                self.deep.extend(self.stack.iter().copied());
            }
            if !self.deep.insert(id) {
                return false;
            }
        }
        self.stack.push(id);
        true
    }

    pub(super) fn leave(&mut self, id: u32) {
        debug_assert_eq!(self.stack.last(), Some(&id));
        if self.layers.last() == Some(&self.stack.len()) {
            self.layers.pop();
        }
        self.stack.pop();
        if self.stack.len() >= LINEAR_CYCLE_GUARD_DEPTH {
            self.deep.remove(&id);
        } else {
            self.deep.clear();
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.stack.is_empty()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaintWalkError {
    Cycle,
    /// The heap could not reserve storage for the next active canvas scope.
    ResourceLimit,
}

/// Which part of the root's existing paint scope belongs to this pass.
/// Descendants always use Complete, including inline variant roots.
#[derive(Clone, Copy)]
pub(super) enum RootPaintScope {
    Complete,
    /// Paint only the static body of a sliceable pass-through container.
    BodyOnly,
    /// Paint the wrapper of a sliceable Component Set after its children.
    ComponentSetOutline,
    /// Capture the input to the root's layer blur. The caller composes its
    /// group opacity/blend around the filtered result. Per-drawable opacity
    /// remains governed by the ordinary group-isolation calculation below.
    LayerBlurSource,
}

impl RootPaintScope {
    fn captures_source(self) -> bool {
        match self {
            Self::Complete | Self::BodyOnly | Self::ComponentSetOutline => false,
            Self::LayerBlurSource => true,
        }
    }
}

/// Paint a shape and its subtree in authored order.
///
/// * `pass`: the walk-wide read-only inputs (pool, modifiers, tile cell,
///   LOD flatten flag).
/// * `parent_matrix`: the parent's accumulated WORLD matrix (D10: matrices
///   compose hierarchically; includes any dragged ancestor's overlay).
/// * `world_opacity`: accumulated ancestor opacity (multiplicative).
/// * `depth`: enclosing occurrence depth, including any filtered ancestors.
///
/// The node's WHOLE scope (body, clip, children) runs under one
/// `save()` + `concat(local)`, so a frame's clip naturally rotates with the
/// frame and bounds its subtree; `restore()` pops both matrix and clip when
/// the DFS leaves the node. Geometry is drawn in LOCAL space (0, 0, w, h):
/// the canvas matrix carries placement.
pub(super) fn paint_subtree(
    canvas: &Canvas,
    pass: &PaintPass,
    id: u32,
    parent_matrix: &Matrix,
    world_opacity: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<(), PaintWalkError> {
    paint_subtree_scope(
        canvas,
        pass,
        id,
        parent_matrix,
        world_opacity,
        depth,
        active,
        RootPaintScope::Complete,
    )
    .map(|_| ())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn paint_subtree_scope(
    canvas: &Canvas,
    pass: &PaintPass,
    id: u32,
    parent_matrix: &Matrix,
    world_opacity: f32,
    depth: usize,
    active: &mut ActivePath,
    scope: RootPaintScope,
) -> Result<Option<Paint>, PaintWalkError> {
    let mut next = Some(PaintNode {
        id,
        parent_matrix: *parent_matrix,
        opacity: world_opacity,
        overrides: pass.overrides.cloned().map(Arc::new),
        inline_variant: false,
        check_effective_leaf: false,
        scope,
    });
    let mut open: Vec<OpenNode> = Vec::new();
    let mut error = None;
    loop {
        if let Some(node) = next.take() {
            match enter_node(canvas, pass, node, depth + open.len(), active) {
                Ok(Some(frame)) if frame.children.len() == 0 && frame.variant.is_none() => {
                    let composition = frame.finish(canvas, pass, active);
                    if open.is_empty() {
                        return Ok(composition);
                    }
                }
                Ok(Some(frame)) => {
                    if open.try_reserve(1).is_err() {
                        frame.finish(canvas, pass, active);
                        error = Some(PaintWalkError::ResourceLimit);
                    } else {
                        open.push(frame);
                    }
                }
                Ok(None) => {}
                Err(cause) => error = Some(cause),
            }
        }
        let Some(frame) = open.last_mut() else {
            return error.map_or(Ok(None), Err);
        };
        if frame.in_variant {
            canvas.restore();
            frame.in_variant = false;
        }
        if error.is_none() && !pass.backdrop_capture.is_some_and(|capture| capture.done()) {
            if let Some((node, source_base)) = frame.variant.take() {
                canvas.save();
                canvas.concat(&source_base);
                frame.in_variant = true;
                next = Some(node);
                continue;
            }
            let child = if frame.node.overrides.is_some() {
                // Width, visibility, effects and component swaps can differ from
                // the source. Cull after resolving this occurrence's shape.
                frame.children.next()
            } else {
                frame.children.find(|&&id| {
                    pass.pool.get(id).is_some_and(|s| {
                        !is_subpixel_leaf(
                            s,
                            pass.pool,
                            pass.factor,
                            pass.modifiers,
                            pass.text_layout,
                        )
                    })
                })
            };
            if let Some(&id) = child {
                next = Some(PaintNode {
                    id,
                    parent_matrix: frame.world,
                    opacity: frame.scope.body_opacity,
                    overrides: frame.node.overrides.clone(),
                    inline_variant: frame.node.inline_variant,
                    check_effective_leaf: frame.node.overrides.is_some(),
                    scope: RootPaintScope::Complete,
                });
                continue;
            }
        }
        let frame = open.pop().expect("current node");
        let composition = frame.finish(canvas, pass, active);
        if open.is_empty() {
            return error.map_or(Ok(composition), Err);
        }
    }
}

struct PaintNode<'a> {
    id: u32,
    parent_matrix: Matrix,
    opacity: f32,
    overrides: Option<Arc<OverrideContext<'a>>>,
    inline_variant: bool,
    check_effective_leaf: bool,
    scope: RootPaintScope,
}

/// A canvas scope remains open until both its variant and its authored children
/// have finished. Its continuation lives with its resources on the heap.
struct OpenNode<'a> {
    node: PaintNode<'a>,
    source: &'a Shape,
    effective: Option<Box<Shape>>,
    eff: crate::scene::modifiers::EffectiveLocal,
    world: Matrix,
    scope: NodeScope,
    intersects: bool,
    layers: ScopeLayers,
    restore_count: usize,
    children: std::slice::Iter<'a, u32>,
    variant: Option<(PaintNode<'a>, Matrix)>,
    in_variant: bool,
}

impl OpenNode<'_> {
    fn finish(self, canvas: &Canvas, pass: &PaintPass, active: &mut ActivePath) -> Option<Paint> {
        let shape = self.effective.as_deref().unwrap_or(self.source);
        if let Some(trace) = pass.component_set_outline_trace {
            if self.intersects && self.scope.component_set_outline {
                trace.set(true);
            }
        }
        let finishing = pass
            .backdrop_capture
            .is_none_or(|capture| !capture.done() && capture.inside_layer(active.ids().len()));
        let composition = if finishing {
            self.scope.finish_layers(
                canvas,
                &shape.kind,
                || Some(shape),
                &self.eff,
                self.intersects,
                self.layers,
            )
        } else {
            None
        };
        canvas.restore_to_count(self.restore_count);
        active.leave(self.node.id);
        composition
    }
}

fn enter_node<'a>(
    canvas: &Canvas,
    base: &PaintPass<'a>,
    node: PaintNode<'a>,
    depth: usize,
    active: &mut ActivePath,
) -> Result<Option<OpenNode<'a>>, PaintWalkError> {
    let id = node.id;
    if base
        .backdrop_capture
        .is_some_and(|capture| !capture.visits(active.ids(), id))
    {
        return Ok(None);
    }
    let Some(source) = base.pool.get(id) else {
        return Ok(None);
    };
    let relevant = if node.inline_variant {
        None
    } else {
        base.relevant
    };
    let pass = &PaintPass {
        overrides: node.overrides.as_deref(),
        relevant,
        paint_component_set_outlines: base.paint_component_set_outlines
            && !node.inline_variant
            && !matches!(node.scope, RootPaintScope::BodyOnly),
        ..*base
    };
    let captures_source = node.scope.captures_source();
    let depth_in_path = active.ids().len() + 1;
    let paint_here = pass
        .backdrop_capture
        .is_none_or(|capture| capture.inside_layer(depth_in_path));
    let open_layer = pass
        .backdrop_capture
        .is_none_or(|capture| capture.opens_layer(depth_in_path));
    let overridden = pass
        .overrides
        .and_then(|ov| ov.apply_shape(id, source).map(Box::new));
    let effective_source = overridden.as_deref().unwrap_or(source);
    // An inherited record can move a nested variant's descendants beyond
    // either authored box. Their resolved bodies own the final visibility test.
    let inherited_variant = matches!(source.kind, Kind::Instance)
        && pass
            .overrides
            .is_some_and(|lens| lens.can_change_variant_contents());
    if node.check_effective_leaf
        && !inherited_variant
        && is_subpixel_leaf(
            effective_source,
            pass.pool,
            pass.factor,
            pass.modifiers,
            pass.text_layout,
        )
    {
        return Ok(None);
    }
    let has_instance_appearance = matches!(source.kind, Kind::Instance)
        && (!effective_source.fills.is_empty()
            || !effective_source.strokes.is_empty()
            || !effective_source.effects.is_empty());
    let instance_body = has_instance_appearance.then(|| {
        // The outer instance's appearance overrides its variant root.
        let mut body = Box::new(effective_source.clone());
        body.fills.clear();
        body.strokes.clear();
        body.effects.clear();
        body
    });
    let s = instance_body.as_deref().unwrap_or(effective_source);
    // A procedural effect captures its source before its output appearance.
    let content_root = (pass.program_content_root == Some(id))
        .then(|| Box::new(super::program_effect::content_root_body(s)));
    let s = content_root.as_deref().unwrap_or(s);

    // Skip invisible subtrees entirely (children inherit invisibility).
    //
    // ── B.1a: PER-INSTANCE VISIBILITY OVERRIDE (bidirectional) ───────────────
    // EFFECTIVE visibility = the instance's override if it carries one, ELSE the
    // node's own wire flag. When painting inside an instance's variant subtree
    // (`pass.overrides` set) a node whose `componentPropertyRefs.visible` (slot 0)
    // has an explicit boolean in THIS instance's `componentProperties` uses that
    // value, in BOTH directions: an explicit `true` SHOWS a child whose wire
    // `visible` is FALSE (the CP-C-resolved default-hidden case), and a `false`
    // HIDES a default-shown one. (The old code short-circuited on `!s.visible`
    // BEFORE the lens, so a default-hidden bound child could never be un-hidden.)
    // A node with no visible ref, no override in scope, or a missing/non-bool
    // value falls back to its own `s.visible`, so ordinary tile content and
    // un-overridden instances paint byte-identically to before. This is a lens on
    // the existing inline walk, never a materialized override-applied clone, so
    // instance A can hide a child while instance B (same variant) shows it.
    // (characters / mainComponent refs ride the SAME `component_prop_refs`; their
    // PAINT resolution is CP-D / CP-E: decoded now, not acted on here.)
    let effective_visible = pass
        .overrides
        .map(|overrides| overrides.resolve_shape_visible(s))
        .unwrap_or(s.visible);
    if !effective_visible {
        return Ok(None);
    }

    // METRICS (8a.1): count this node as VISITED by the per-tile paint walk;
    // summed over every painted tile this frame. The number that validates the
    // tiling hypothesis (must stay ~flat as scene size grows). Counted AFTER the
    // existence + visibility checks, so it tracks nodes the DFS actually
    // processes; the recursion is `relevant`-pruned by the caller, so a subtree
    // with no candidate in the tile is never reached here.
    crate::metrics::bump_paint_walk_nodes();

    let reveal = pass.scene_reveals.and_then(|plan| plan.nodes.get(&id));
    if reveal.is_some_and(|reveal| reveal.opacity <= 0.) {
        return Ok(None);
    }
    let canonical_eff = pass.modifiers.effective_local(s);
    // Artificial growth affects only the painted body. Existing children keep
    // canonical coordinates and clipping, including at zero painted height.
    let local = local_matrix(&canonical_eff);
    let world_matrix = node.parent_matrix * local;
    let eff = crate::scene::modifiers::EffectiveLocal {
        h: canonical_eff.h * reveal.map_or(1., |reveal| reveal.clip),
        ..canonical_eff
    };

    // ── C.4 GROUP COMPOSITION (D2 flatten-opacity + D4 pass-through) ──────────
    // A container (a node WITH children) composes its subtree as a UNIT under
    // two conditions, each pushing ONE `save_layer` around the whole scope
    // (own fills/strokes + children + inner shadows):
    //
    //   D2 flatten-opacity (nested-layer opacity): when the container's
    //   opacity < 1, the layer's alpha halves the FLATTENED result, so
    //   overlapping children do NOT show through one another (the layer makes
    //   the group one half-transparent sheet). Without it, each child's paint
    //   alpha is multiplied independently (the B.7 baseline this REPLACES) and
    //   overlaps composite wrong.
    //   OPTIMIZATION (Flutter `Layer.alpha`): a container that is a SINGLE
    //   drawable, 0 or 1 direct child AND no own visible fill/stroke, needs
    //   no layer: there's nothing to flatten against, so propagating alpha down
    //   the normal chain produces identical pixels. Pinned by a golden-equality
    //   test against the always-layer path. (Disjoint-children detection is the
    //   richer Flutter opt; costly, so v1 stops at the single-drawable case.)
    //
    //   D4 container blend: `blend_mode == PassThrough` (the wire default for a
    //   "normal" frame/section; see DeltaSerializerV2 `coreBlendMode`) means NO
    //   isolation: children blend against the backdrop BENEATH the container
    //   (just recurse, each child carries its own blend). A REAL blend
    //   (multiply/screen/…) isolates the subtree into one unit that composites
    //   with that blend against the backdrop → a layer whose paint carries the
    //   Skia blend. `Normal` (byte 1) means ISOLATE-without-blend (a plain
    //   layer); the wire never produces it on a container today (normal →
    //   pass-through), so the explicit force-normal-isolation case is the
    //   DEFERRED model-change follow-up, but the dispatch below handles it
    //   correctly regardless (PassThrough → no layer; anything else → layer).
    //   For a LEAF, a real node-level blend likewise isolates it as a unit
    //   (leaf `Normal` → no layer; per-fill blends are already handled in B.3).
    //
    // INTERACTION: opacity < 1 AND a real blend ⇒ ONE combined layer carrying
    // both the alpha and the blend on its paint (never two stacked layers).
    //
    // CONTAINER DEFINITION (cross-link: keep consistent): here "container" =
    // a node WITH children (structural). The wire's container→pass-through
    // blend mapping (`DeltaSerializerV2.coreBlendMode`) defines it by KIND
    // (frame || section) instead. The two converge today (only frame/section
    // hold children), but if a new container KIND is added it must be reflected
    // in BOTH places, `coreBlendMode`'s kind list AND any kind-specific
    // container logic here, or a "normal" container would isolate-instead-of-
    // pass-through (or vice versa).
    let node_scope = prepare_node_scope(
        pass,
        s,
        effective_source,
        canonical_eff,
        node.opacity,
        captures_source,
    );
    let body_opacity = node_scope.body_opacity;
    let mut intersects = rects_touch(
        world_matrix.map_rect(node_scope.body_rect).0,
        pass.tile_world,
    );
    if inherited_variant {
        intersects = true;
    } else if !intersects && matches!(s.kind, Kind::Instance) {
        // A direct hit on the instance body proves visibility without walking
        // its entire source hierarchy again at each nested occurrence.
        let [l, t, r, b] = subtree_painted_outset_per_side(
            pass.pool,
            effective_source,
            pass.modifiers,
            pass.text_layout,
        );
        let full = Rect::new(-l, -t, canonical_eff.w + r, canonical_eff.h + b);
        intersects = rects_touch(world_matrix.map_rect(full).0, pass.tile_world);
    }

    // SHADOW LOD (per-effect, device-size): drop/inner/text shadows paint when the
    // global `show_shadows` flag is on (normal zoom) OR, the fix, when THIS shape's
    // shadow is still perceptible by its OWN footprint far zoomed out. A tiny shadow
    // drops below the global threshold (perf); a big shadow (huge spread/blur on a
    // dot) keeps painting, because a global zoom flag can't see that its cast is
    // still large on screen. Deterministic in (shadow size, factor): no motion
    // state, so a cached tile is always correct at rest.
    let shadows_visible = node_scope.shadows_visible;

    let clips = node_scope.clips;

    // EARLY-OUT: a clipping frame whose mapped AABB misses the tile bounds its
    // ENTIRE subtree (children are clipped to the body, which is a subset of
    // the reach-inflated AABB; the frame's OWN stroke/shadow overhang is
    // inside the inflation), so nothing inside can paint into this tile:
    // skip the recursion.
    if clips && !intersects {
        return Ok(None);
    }

    // A picture with its own 3σ input can render a single wide Gaussian
    // without borrowing the tile margin. This also handles a rejected native
    // batch and a blur inside an unsplit container. Backdrop replay and
    // effective instance roots have their own source/visibility semantics.
    if pass.isolate_wide_blurs
        && !s.effects.is_empty()
        && node_scope.fused_blur.is_none()
        && matches!(node.scope, RootPaintScope::Complete)
        && pass.overrides.is_none()
        && pass.backdrop_capture.is_none()
        && pass.guide_backdrop.is_none()
        && super::filtered::paint_wide_blur(
            canvas,
            pass,
            id,
            &node.parent_matrix,
            node.opacity,
            depth,
            active,
        )?
    {
        return Ok(None);
    }

    // Fade the complete output, including a procedural effect's replacement
    // draw. A bake of this node is the input to that draw, before its opacity.
    let restore_count = canvas.save_count();
    let reveal_opacity = reveal.filter(|r| r.opacity < 1. && pass.program_content_root != Some(id));
    if let Some(reveal) = reveal_opacity.filter(|_| open_layer) {
        begin_reveal_opacity(canvas, reveal.opacity);
    }
    // PROGRAM EFFECTS: drawn from a node-local image of the subtree, in place
    // of painting it (see `program_effect`).
    if !captures_source && paint_here {
        if let Some(result) = super::program_effect::paint_through_program_effects(
            canvas,
            pass,
            s,
            &eff,
            &local,
            &world_matrix,
            &node_scope,
            depth,
            active,
        ) {
            canvas.restore_to_count(restore_count);
            return result.map(|()| None);
        }
    }

    if !active.enter(id) {
        canvas.restore_to_count(restore_count);
        return Err(PaintWalkError::Cycle);
    }

    // Enter the node's coordinate space. The canvas already carries the tile
    // transform (and the ancestors' matrices, concat'd by the recursion), so
    // CONCAT, never set_matrix, preserves it.
    canvas.save();
    canvas.concat(&local);
    // GROUP COMPOSITION LAYER (C.4: D2/D4): pushed OUTSIDE the blur layer so a
    // group's opacity/blend applies to the FINAL (already-blurred) result. One
    // layer carries both the alpha and any real blend.

    // LAYER BLUR (C.1): one save_layer per visible blur effect, wrapping the
    // node's whole scope; shadows, body, and children (see the module's
    // blur-children decision).
    // Pushed even when the body misses the tile: a child inside the tile
    // must still paint blurred. NOT LOD-gated (blur ≠ shadow). Counted into the
    // same per-frame save_layer tally as the D2/D4 layers (step 1b telemetry).
    //
    // BAKE-TOGETHER (audit BLOK 4 / P4): effects paint LIVE into every tile;
    // INCLUDING in fast-mode. The tile bake writes the CACHE, so dropping the
    // filter here would bake an effect-less tile that persists until the settle
    // re-bake → the "blur, no blur" flicker on every pan/zoom. The filter runs
    // inside the bleed scratch (`bake_tile_with_bleed`), so it samples neighbor
    // pixels across the tile edge and the result is seam-free; cached tiles then
    // hold the FINAL pixels, so a static view pays zero filter work.

    // LAYER-ALLOCATION BOUNDS: a leaf (no children) or a CLIPPING frame cannot
    // paint outside its box + painted reach (strokes, shadows, the blur's own
    // 3σ write extent: all folded into `painted_outset`), so the blur layer
    // allocates shape-sized instead of scratch-sized (the measured 91×-plain
    // cost of unbounded per-shape layers on dense fields). Open containers
    // (children may overflow) keep the unbounded layer.
    // LEAF-SOLID FUSION (see fused_leaf_blur_sigma): the common blurred-chip
    // case skips the save_layer entirely; the σ rides the fill paint as a
    // mask or image filter (exact coverage-color relation for solid fills).
    let fused_blur = node_scope.fused_blur;
    let layers = if open_layer {
        node_scope.begin_layers(canvas, pass, || Some(s), &eff)
    } else {
        ScopeLayers { blur_layers: 0 }
    };
    if pass.guide_backdrop.is_some()
        && (reveal_opacity.is_some()
            || layers.blur_layers > 0
            || (!captures_source && node_scope.group_paint.is_some()))
    {
        active.layers.push(depth_in_path);
    }

    let mut variant = None;
    if intersects && !matches!(node.scope, RootPaintScope::ComponentSetOutline) {
        if paint_here {
            paint_body(
                canvas,
                pass,
                s,
                eff,
                body_opacity,
                shadows_visible,
                fused_blur,
                world_matrix,
                Some(active),
            );
            if pass.backdrop_capture.is_some_and(|capture| capture.done()) {
                canvas.restore_to_count(restore_count);
                active.leave(id);
                return Ok(None);
            }
        }
        if matches!(s.kind, Kind::Instance) {
            let swapped = source
                .component_prop_refs
                .and_then(|refs| refs[2])
                .and_then(|def| pass.overrides.and_then(|lens| lens.resolve_swap(def)));
            if let Some(id) = swapped.or(s.instance_variant) {
                let snapshot = (pass.overrides.is_none()
                    && pass
                        .scene_reveals
                        .is_none_or(|plan| !plan.variants.contains(&id)))
                .then(|| {
                    pass.instances
                        .resolved_instance_snapshot(id, pass.instances.props_hash(s.id))
                })
                .flatten()
                .filter(|_| body_opacity == 1.)
                .and_then(|snapshot| exact_copy(snapshot, &world_matrix, pass.factor));
                if let Some(snapshot) = snapshot {
                    draw_instance(canvas, Some(snapshot), body_opacity);
                } else if let Some(master) = base.pool.get(id) {
                    let source_base =
                        instance_source_pose_base_matrix(&pass.modifiers.effective_local(master));
                    let overrides = OverrideContext::nested(
                        source,
                        source,
                        source.id,
                        id,
                        node.overrides.clone(),
                    );
                    variant = Some((
                        PaintNode {
                            id,
                            parent_matrix: world_matrix * source_base,
                            opacity: body_opacity,
                            overrides: overrides.map(Arc::new),
                            inline_variant: true,
                            check_effective_leaf: false,
                            scope: RootPaintScope::Complete,
                        },
                        source_base,
                    ));
                }
            }
        }
    }
    let children = match node.scope {
        RootPaintScope::BodyOnly => &[],
        RootPaintScope::ComponentSetOutline => {
            node_scope.clip_children(canvas);
            &[]
        }
        RootPaintScope::Complete | RootPaintScope::LayerBlurSource => {
            node_scope.clip_children(canvas);
            relevant.map_or_else(|| base.pool.children_of(id), |tree| tree.children_of(id))
        }
    };
    Ok(Some(OpenNode {
        node,
        source,
        effective: content_root.or(instance_body).or(overridden),
        eff,
        world: world_matrix,
        scope: node_scope,
        intersects,
        layers,
        restore_count,
        children: children.iter(),
        variant,
        in_variant: false,
    }))
}

pub(super) fn begin_reveal_opacity(canvas: &Canvas, opacity: f32) {
    let mut paint = Paint::default();
    paint.set_alpha_f(opacity);
    tracked_save_layer(canvas, &paint);
}

/// Static decisions of a node scope. Their inputs do not change when only a
/// translation group's two scalars move; culling and Canvas placement do.
pub(super) struct NodeScope {
    pub body_opacity: f32,
    pub body_rect: Rect,
    group_paint: Option<Paint>,
    pub clips: bool,
    pub clip_path: Option<skia_safe::Path>,
    pub shadows_visible: bool,
    pub fused_blur: Option<f32>,
    blur_bounds: Option<Rect>,
    captures_source: bool,
    component_set_outline: bool,
    anti_alias: bool,
}

/// Only this owner interprets group/effect/clip lifetime. Traversals own their
/// matrix placement and the enclosing save, including the compiled leaf shortcut.
#[derive(Clone, Copy, Default)]
pub(super) struct ScopeLayers {
    blur_layers: usize,
}

impl NodeScope {
    pub(super) fn needs_canvas_scope(&self) -> bool {
        self.clips || (!self.captures_source && self.group_paint.is_some())
    }

    /// Open only the group opacity/blend layer, for a node drawn in one piece
    /// (from its program effects' output). Returns whether one was opened.
    pub(super) fn begin_group(&self, canvas: &Canvas) -> bool {
        match self.group_paint.as_ref() {
            Some(paint) if !self.captures_source => {
                tracked_save_layer(canvas, paint);
                true
            }
            _ => false,
        }
    }

    pub(super) fn begin_layers<'a>(
        &self,
        canvas: &Canvas,
        pass: &PaintPass,
        effect_shape: impl FnOnce() -> Option<&'a crate::scene::shape::Shape>,
        eff: &crate::scene::modifiers::EffectiveLocal,
    ) -> ScopeLayers {
        // Group opacity/blend encloses the already-blurred result. Source capture
        // returns that paint to its caller instead of applying either outer layer.
        if !self.captures_source {
            if let Some(paint) = self.group_paint.as_ref() {
                tracked_save_layer(canvas, paint);
            }
        }
        let blur_layers = if self.captures_source || self.fused_blur.is_some() {
            0
        } else {
            effect_shape().map_or(0, |shape| {
                push_effect_layers_at(
                    canvas,
                    shape,
                    eff,
                    EffectScope::AroundSubtree,
                    pass.blur_sigma_cap,
                    self.blur_bounds,
                )
            })
        };
        bump_save_layer_count(blur_layers as u32);
        crate::metrics::with_paint(|p| {
            p.blur_layers = p.blur_layers.saturating_add(blur_layers as u32)
        });
        ScopeLayers { blur_layers }
    }

    pub(super) fn clip_children(&self, canvas: &Canvas) {
        if self.clips {
            if let Some(path) = self.clip_path.as_ref() {
                canvas.clip_path(path, skia_safe::ClipOp::Intersect, true);
                crate::metrics::with_paint(|p| p.clips = p.clips.saturating_add(1));
            }
        }
    }

    pub(super) fn finish_layers<'a>(
        &self,
        canvas: &Canvas,
        kind: &Kind,
        effect_shape: impl FnOnce() -> Option<&'a crate::scene::shape::Shape>,
        eff: &crate::scene::modifiers::EffectiveLocal,
        intersects: bool,
        layers: ScopeLayers,
    ) -> Option<Paint> {
        // Inner shadows follow the body and clipped children, before the blur
        // and group layers are popped. An unclipped body's miss never skips children.
        if intersects && self.shadows_visible && !matches!(kind, Kind::Slice) {
            if let Some(shape) = effect_shape() {
                draw_effects_at(
                    canvas,
                    shape,
                    eff,
                    EffectScope::OverSubtree,
                    self.body_opacity,
                );
            }
        }
        // Last of the set's own paint, so later siblings cover it.
        if intersects && self.component_set_outline {
            draw_component_set_outline(canvas, eff, self.body_opacity, self.anti_alias);
        }
        for _ in 0..layers.blur_layers {
            canvas.restore();
        }
        if self.captures_source {
            self.group_paint.clone()
        } else {
            if self.group_paint.is_some() {
                canvas.restore();
            }
            None
        }
    }
}
pub(super) fn prepare_node_scope(
    pass: &PaintPass,
    s: &crate::scene::shape::Shape,
    effective_source: &crate::scene::shape::Shape,
    eff: crate::scene::modifiers::EffectiveLocal,
    world_opacity: f32,
    captures_source: bool,
) -> NodeScope {
    let is_container = !pass.pool.children_of(s.id).is_empty();
    let needs_alpha_layer = is_container
        && s.opacity < 1.
        && effective_drawables(
            &WithSubstitutedShape {
                inner: pass.pool,
                id: s.id,
                shape: s,
            },
            s.id,
        ) > 1;
    let needs_blend_layer = !matches!(s.blend_mode, BlendMode::PassThrough | BlendMode::Normal);
    let next_opacity = world_opacity * s.opacity;
    let body_opacity = if needs_alpha_layer { 1. } else { next_opacity };
    let group_paint = if needs_alpha_layer || needs_blend_layer {
        let mut paint = Paint::default();
        if needs_alpha_layer {
            paint.set_alpha_f(next_opacity.clamp(0., 1.));
        }
        if needs_blend_layer {
            apply_user_blend(&mut paint, s.blend_mode);
        }
        Some(paint)
    } else {
        None
    };
    let cull_shape = if matches!(effective_source.kind, Kind::Instance) {
        effective_source
    } else {
        s
    };
    let [l, t, r, b] = crate::render::effects::painted_outset_per_side(cull_shape);
    // Where the body PAINTS, not its box: text ink and an authored contour can
    // both leave the box. The per-tile cull, the retained picture's bounds and
    // a leaf's blur layer all read this one rect.
    let [bl, bt, br, bb] = crate::render::paint_extent::body_paint_extent(s, eff.w, eff.h, || {
        super::occurrence_paragraph(
            pass.pool,
            pass.text_layout,
            pass.overrides,
            s,
            (eff.w, eff.h),
        )
    });
    let clips = matches!(s.kind, Kind::Frame) && s.clip_content;
    let fused_blur = if captures_source {
        None
    } else {
        fused_leaf_blur_sigma(s, is_container)
    };
    let blur_bounds = if !is_container {
        let reach = crate::render::effects::painted_outset(s);
        Some(Rect::new(bl - reach, bt - reach, br + reach, bb + reach))
    } else if clips {
        let reach = crate::render::effects::painted_outset(s);
        Some(Rect::new(-reach, -reach, eff.w + reach, eff.h + reach))
    } else {
        None
    };
    NodeScope {
        body_opacity,
        body_rect: Rect::new(bl - l, bt - t, br + r, bb + b),
        group_paint,
        clips,
        clip_path: if clips { silhouette(s, &eff) } else { None },
        shadows_visible: pass.show_shadows || shadow_perceptible(s, pass.factor),
        fused_blur,
        blur_bounds,
        captures_source,
        component_set_outline: pass.paint_component_set_outlines && has_wrapper(pass.pool, s),
        anti_alias: pass.edges().for_thickness(0.0),
    }
}

/// Intrinsic local drawing shared by ordinary traversal and retained bodies.
/// Placement, ancestor clipping, group isolation and descendant scopes belong
/// to the caller. The instance branch still uses the ordinary occurrence walk.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_body(
    canvas: &Canvas,
    pass: &PaintPass,
    s: &Shape,
    eff: crate::scene::modifiers::EffectiveLocal,
    body_opacity: f32,
    shadows_visible: bool,
    fused_blur: Option<f32>,
    world_matrix: Matrix,
    active: Option<&ActivePath>,
) {
    // PAINT BREAKDOWN: this node paints its body into this tile; tally its kind.
    bump_paint_kind(&s.kind);
    if matches!(s.kind, Kind::Slice) {
        // SLICE (B.6): a dedicated marker pass INSTEAD of fills/strokes;
        // the dashed outline is an internal painting rule (the wire sends
        // no fills/strokes for slices; any that arrive are ignored). A
        // slice paints no effects either. It's a marker.
        if pass.paint_slice_guides {
            draw_slice_marker(
                canvas,
                &eff,
                body_opacity,
                pass.screen_scale,
                pass.edges().for_thickness(0.0),
            );
        }
    } else {
        // Drop shadows UNDER the body (TS parity: shadow containers sit
        // before the main graphics), LOD-gated. InnerShadow (C.2) and
        // BackgroundBlur (C.6) are skipped inside.
        // OPACITY: `body_opacity`, the ancestor accumulation WITHOUT this
        // node's own factor when a D2 alpha layer is consuming it (the
        // layer applies s.opacity once on the flattened result), else the
        // full per-drawable chain (`next_opacity`).
        // Drop shadows render in the bake REGARDLESS of fast-mode: a cached tile
        // must be full-fidelity, else a gesture bakes a shadow-less tile that
        // persists until settle (the flicker). `shadows_visible` (per-effect LOD)
        // gates it: painted while the global flag is on OR this shadow's own cast
        // is still big on screen (a huge shadow on a dot stays far zoomed out).
        if shadows_visible {
            draw_effects_at(canvas, s, &eff, EffectScope::UnderBody, body_opacity);
        }
        if let Some((capture, path)) = pass.backdrop_capture.zip(active) {
            if capture.stop_at(path.ids()) {
                return;
            }
        }
        // BACKGROUND BLUR: frost what is ALREADY on this surface beneath the
        // node, then paint the body into that layer. The walk reaches this
        // node only after everything behind it is painted, so the blur input
        // is simply the surface: no screen-space pass, no separate bucket,
        // and identical in a tile, a variant snapshot and an export. Pushed
        // AFTER the drop shadows (a shadow is cast ONTO the backdrop, so
        // clipping it to the silhouette would erase it) and popped BEFORE the
        // children (they sit sharp on top of the frost, not blurred by it).
        // σ shares the layer-blur cap so it can never sample past the bleed
        // margin this tile actually baked.
        let input = active
            .and_then(|path| super::guide_backdrop::input(pass, s, &eff, &world_matrix, path));
        let replaced_backdrop = input.is_some();
        let frost_layers = match input {
            Some(input) => crate::render::effects::push_background_blur_with_input(
                canvas,
                s,
                &eff,
                pass.blur_sigma_cap,
                Some(input),
            ),
            None => push_effect_layers_at(
                canvas,
                s,
                &eff,
                EffectScope::BehindBody,
                pass.blur_sigma_cap,
                None,
            ),
        };
        // Charge the filter and, if used, the transient replacement layer.
        // The extra restore for a clip does not count toward the GPU budget.
        if frost_layers > 0 {
            bump_save_layer_count(1 + u32::from(replaced_backdrop));
        }
        // IMAGE (C.5): an image node paints its decoded asset (or the gray
        // placeholder when unregistered) UNDER its fills/strokes; TS
        // parity: ImageLoader adds the sprite, then `drawFillsAndStrokes`
        // paints over it. The asset resolves via `pass.images`; fit + mask
        // + mipmaps live in `render/images.rs`.
        if matches!(s.kind, Kind::Image) {
            if let Some(image) = &s.image {
                draw_image(
                    canvas,
                    ImageDraw {
                        detail: Some(pass.images),
                        eff: &eff,
                        image: pass.images.image(image.asset_id),
                        image_ref: image,
                        smoothing: s.corner_smoothing,
                        opacity: body_opacity,
                    },
                );
                crate::metrics::with_paint(|p| p.image_draws = p.image_draws.saturating_add(1));
            }
        }
        // GRADIENT LOD (per-effect, device-size): flatten a gradient to a solid
        // ONLY when the shape it fills is a near-dot on screen (its ramp is then
        // imperceptible AND there are the most of them → the batchable-solid win).
        // Deterministic in (size, factor): no motion-state input, so a cached
        // tile is always correct at rest (no intermittent flat-vs-gradient). A big
        // shadow/blur on a tiny shape is a SEPARATE per-effect decision (its own
        // footprint), never gated by this.
        let flatten_gradient = gradient_below_perceptible(eff.w, eff.h, pass.factor);
        draw_shape_fills(
            canvas,
            s,
            pass.images,
            &eff,
            body_opacity,
            flatten_gradient,
            // FAST-MODE (B1): edge AA off while moving, except on thin features;
            // on at rest so goldens stay byte-identical.
            pass.edges()
                .for_thickness(silhouette_min_thickness(s, &eff)),
            pass.path_simplify_area,
            fused_blur,
            super::fills::ProgramScope {
                provider: pass.programs,
                world: &world_matrix,
                factor: pass.factor,
            },
        );
        // TEXT (B.1): blit the node's already-laid-out paragraphs. The
        // EXPENSIVE layout ran ONCE in the render pre-pass and is cached by
        // node id; `paint_text` only calls `paragraph.paint()`, clipped to
        // this tile by the canvas. It does NO layout (the speed mechanism).
        // A miss (not yet laid out / greeked this frame) paints nothing.
        // Drawn in node-local space, like fills (the world matrix is on the
        // canvas). `v_offset` is the vertical-align shift: 0.0 in B.1
        // (B.7 fills it). Painted AFTER fills so a text node's fill (e.g. a
        // highlight) sits under the glyphs.
        if matches!(s.kind, Kind::Text) {
            // A program paints a node-local box; glyph runs have no such box.
            // The text foreground draws a program fill as nothing (its paint
            // is transparent), and the refusal is reported once per program.
            let span_fills = s
                .text
                .iter()
                .flat_map(|text| &text.paragraphs)
                .flat_map(|paragraph| &paragraph.spans)
                .flat_map(|span| &span.fills);
            for fill in s.fills.iter().chain(span_fills).filter(|f| f.visible) {
                if let crate::scene::paint_data::Paint::Program { wire_id, .. } = fill.paint {
                    pass.programs
                        .refuse(wire_id, "a program fill on text draws nothing");
                }
            }
            // Text always renders real glyphs at every zoom. There is NO
            // greek-bar fallback (it read as an ugly solid box; reference
            // renderers keep real text instead) and NO sub-pixel LOD cull. At
            // extreme zoom-out a glyph just collapses into a cheap sub-pixel
            // smudge (Skia clips it), never a box. A cache miss (text not laid
            // out yet) simply paints nothing.
            let cached = super::occurrence_paragraph(
                pass.pool,
                pass.text_layout,
                pass.overrides,
                s,
                (eff.w, eff.h),
            );
            if let Some(cached) = cached {
                // Vertical-align shift (B.7): CHEAP, computed here per frame,
                // NO layout (reads the cached `total_height`).
                // Use the EFFECTIVE box height (`eff.h`, modifier-aware), the
                // same height the cached layout keyed on, so centering tracks a
                // live resize gesture instead of lagging on the committed `s.h`.
                // At rest `eff.h == s.h`, so goldens are unchanged.
                // Shared with `text_paint_extent`: the region the tile index and
                // the cull cover has to be where these very glyphs are drawn.
                let v_offset = text_vertical_offset(s.text.as_ref(), eff.h, cached.total_height);
                // TEXT DROP SHADOW (B.9): a text node's `silhouette` is None,
                // so `draw_drop_shadows` (above) casts nothing for it; the
                // shadow of TEXT is the shadow of its GLYPHS. `paint_text_shadows`
                // re-paints the cached paragraphs through a `drop_shadow_only`
                // image-filter layer so the blurred + offset glyph silhouette
                // lands UNDER the fill/stroke glyphs. LOD-gated like every
                // other drop shadow (`shadows_visible`). Renders in fast-mode too:
                // a cached tile must carry it (no flicker on motion).
                if shadows_visible {
                    paint_text_shadows(
                        canvas,
                        cached,
                        0.0,
                        0.0,
                        v_offset,
                        &s.effects,
                        body_opacity,
                    );
                }
                paint_text(canvas, cached, 0.0, 0.0, v_offset, body_opacity);
            }
        }
        // Strokes after fills (TS parity; see the module PAINT SCOPE
        // note), and BEFORE the frame clip below: a frame's own stroke
        // straddles its outline, so clipping it to its own bounds would
        // halve it.
        // FAST-MODE (B1): stroke edge AA off while moving, except thin strokes.
        draw_shape_strokes(
            canvas,
            s,
            &eff,
            body_opacity,
            flatten_gradient,
            pass.edges(),
        );
        for _ in 0..frost_layers {
            canvas.restore();
        }
        // The CSS position for an inset shadow: above the body, below the
        // descendants. Unoccupied today, our inner shadow sits at
        // `OverSubtree`, and present so that moving it is a change to the
        // registry alone, never to this walk.
        draw_effects_at(canvas, s, &eff, EffectScope::OverBody, body_opacity);
    }
}

#[cfg(test)]
mod active_path_tests {
    use super::{ActivePath, LINEAR_CYCLE_GUARD_DEPTH};

    #[test]
    fn rejects_a_cycle_in_the_shallow_linear_path() {
        let mut path = ActivePath::default();
        assert!(path.enter(7));
        assert!(path.enter(8));
        assert!(!path.enter(7));
        path.leave(8);
        path.leave(7);
        assert!(path.is_empty());
    }

    #[test]
    fn deep_path_promotes_to_hash_membership_and_unwinds_cleanly() {
        let mut path = ActivePath::default();
        for id in 0..LINEAR_CYCLE_GUARD_DEPTH as u32 + 8 {
            assert!(path.enter(id));
        }
        assert!(!path.enter(0), "a deep ancestor must still be detected");
        for id in (0..LINEAR_CYCLE_GUARD_DEPTH as u32 + 8).rev() {
            path.leave(id);
        }
        assert!(path.is_empty());
        assert!(path.enter(0), "a completed subtree must release membership");
        path.leave(0);
    }
}
