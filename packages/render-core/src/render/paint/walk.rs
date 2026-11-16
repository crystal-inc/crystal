//! The per-node recursive paint walk (`paint_subtree`): one `save()`+`concat`
//! per node, body → children → over-body effects, group-opacity/blend isolation,
//! clipping, the tile-local prune + sub-pixel skip. The hot core of the tile
//! raster; never inlined (large recursive fn).

use std::collections::HashSet;

use skia_safe::{Canvas, Matrix, Paint, Rect};

use crate::render::effects::{
    draw_effects_at, fused_leaf_blur_sigma, push_effect_layers_at, EffectScope,
};
use crate::render::geometry::silhouette;
use crate::render::images::{draw_image, ImageDraw};
use crate::render::instances::{draw_instance, resolved_painted_outset_per_side};
use crate::render::paints::apply_user_blend;
use crate::render::strokes::draw_shape_strokes;
use crate::render::text::{
    effective_layout_box, paint_text, paint_text_shadows, text_paint_extent, text_stroke,
    text_vertical_offset, OccurrenceTextLayoutKey,
};
use crate::render::transform::{instance_source_pose_base_matrix, local_matrix};
use crate::scene::paint_data::BlendMode;
use crate::scene::shape::Kind;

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
}

impl ActivePath {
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

/// Recursion-depth cap for `paint_subtree` (P0 #13, defense-in-depth). This
/// function recurses through the REAL Rust call stack (unlike the explicit-
/// stack DFS in `ShapesPool::remove` / `update_subtree_tiles`), so a
/// parent-link cycle would stack-overflow-abort here instead of hang. The
/// primary defense is `apply_delta_v2`'s `would_create_parent_cycle` wire
/// guard, which makes a cycle unconstructible in the first place — this cap
/// mirrors the codebase's existing hop-cap convention (`ShapesPool::
/// owning_variants_of` / `parent_world_affine`, 10_000) so it should never
/// actually trigger in practice.
pub(crate) const MAX_PAINT_DEPTH: usize = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaintWalkError {
    Cycle,
    DepthLimit,
}

/// Which part of the root's existing paint scope belongs to this pass.
/// Descendants always use Complete, including inline variant roots.
#[derive(Clone, Copy)]
pub(super) enum RootPaintScope {
    Complete,
    /// Capture the input to the root's layer blur. The caller composes its
    /// group opacity/blend around the filtered result. Per-drawable opacity
    /// remains governed by the ordinary group-isolation calculation below.
    LayerBlurSource,
}

impl RootPaintScope {
    fn captures_source(self) -> bool {
        match self {
            Self::Complete => false,
            Self::LayerBlurSource => true,
        }
    }
}

/// Recursively paint a shape and its subtree into the tile canvas.
///
/// * `pass` — the walk-wide read-only inputs (pool, modifiers, tile cell,
///   LOD flatten flag).
/// * `parent_matrix` — the parent's accumulated WORLD matrix (D10: matrices
///   compose hierarchically; includes any dragged ancestor's overlay).
/// * `world_opacity` — accumulated ancestor opacity (multiplicative).
/// * `depth` — recursion depth from the root of this walk (0 at the root
///   call in `entry.rs`); see `MAX_PAINT_DEPTH`.
///
/// The node's WHOLE scope — body, clip, children — runs under one
/// `save()` + `concat(local)`, so a frame's clip naturally rotates with the
/// frame and bounds its subtree; `restore()` pops both matrix and clip when
/// the DFS leaves the node. Geometry is drawn in LOCAL space (0, 0, w, h) —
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
    let captures_source = scope.captures_source();
    let Some(source) = pass.pool.get(id) else {
        return Ok(None);
    };
    let overridden = pass.overrides.and_then(|ov| ov.apply_shape(id, source));
    let effective_source = overridden.as_ref().unwrap_or(source);
    let instance_body = if matches!(source.kind, Kind::Instance)
        && (!effective_source.fills.is_empty()
            || !effective_source.strokes.is_empty()
            || !effective_source.effects.is_empty())
    {
        // An instance's own appearance sections are override payload for its
        // active variant root, not a second body painted on the outer instance.
        let mut body = effective_source.clone();
        body.fills.clear();
        body.strokes.clear();
        body.effects.clear();
        Some(body)
    } else {
        None
    };
    let s = if let Some(body) = instance_body.as_ref() {
        body
    } else if let Some(effective) = overridden.as_ref() {
        effective
    } else {
        source
    };
    // Baking this node's subtree for its own program effects: it paints as
    // their input, without what applies to their output.
    let content_root = (pass.program_content_root == Some(id))
        .then(|| super::program_effect::content_root_body(s));
    let s = content_root.as_ref().unwrap_or(s);

    // Skip invisible subtrees entirely (children inherit invisibility).
    //
    // ── B.1a — PER-INSTANCE VISIBILITY OVERRIDE (bidirectional) ───────────────
    // EFFECTIVE visibility = the instance's override if it carries one, ELSE the
    // node's own wire flag. When painting inside an instance's variant subtree
    // (`pass.overrides` set) a node whose `componentPropertyRefs.visible` (slot 0)
    // has an explicit boolean in THIS instance's `componentProperties` uses that
    // value — in BOTH directions: an explicit `true` SHOWS a child whose wire
    // `visible` is FALSE (the CP-C-resolved default-hidden case), and a `false`
    // HIDES a default-shown one. (The old code short-circuited on `!s.visible`
    // BEFORE the lens, so a default-hidden bound child could never be un-hidden.)
    // A node with no visible ref, no override in scope, or a missing/non-bool
    // value falls back to its own `s.visible`, so ordinary tile content and
    // un-overridden instances paint byte-identically to before. This is a lens on
    // the existing inline walk, never a materialized override-applied clone, so
    // instance A can hide a child while instance B (same variant) shows it.
    // (characters / mainComponent refs ride the SAME `component_prop_refs`; their
    // PAINT resolution is CP-D / CP-E — decoded now, not acted on here.)
    let effective_visible = pass
        .overrides
        .map(|overrides| overrides.resolve_shape_visible(s))
        .unwrap_or(s.visible);
    if !effective_visible {
        return Ok(None);
    }

    // Defense-in-depth cycle guard (P0 #13) — see `MAX_PAINT_DEPTH`. Bails out
    // of this node (and everything below it) without painting rather than
    // recursing further — matching the hop-cap convention's "stop, don't
    // panic" behavior. Only reachable if a parent-link cycle somehow slipped
    // past `apply_delta_v2`'s wire guard, or a legitimate subtree nests
    // absurdly (10_000+) deep — both pathological, neither a real document.
    if depth >= MAX_PAINT_DEPTH {
        return Err(PaintWalkError::DepthLimit);
    }

    // METRICS (8a.1): count this node as VISITED by the per-tile paint walk —
    // summed over every painted tile this frame. The number that validates the
    // tiling hypothesis (must stay ~flat as scene size grows). Counted AFTER the
    // existence + visibility checks, so it tracks nodes the DFS actually
    // processes; the recursion is `relevant`-pruned by the caller, so a subtree
    // with no candidate in the tile is never reached here.
    crate::metrics::bump_paint_walk_nodes();

    let reveal = pass.scene_reveals.iter().find(|reveal| reveal.id == id);
    if reveal.is_some_and(|reveal| reveal.opacity <= 0.) {
        return Ok(None);
    }
    let canonical_eff = pass.modifiers.effective_local(s);
    // Artificial growth affects only the painted body. Existing children keep
    // canonical coordinates and clipping, including at zero painted height.
    let local = local_matrix(&canonical_eff);
    let world_matrix = *parent_matrix * local;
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
    //   drawable — 0 or 1 direct child AND no own visible fill/stroke — needs
    //   no layer: there's nothing to flatten against, so propagating alpha down
    //   the normal chain produces identical pixels. Pinned by a golden-equality
    //   test against the always-layer path. (Disjoint-children detection is the
    //   richer Flutter opt; costly, so v1 stops at the single-drawable case.)
    //
    //   D4 container blend: `blend_mode == PassThrough` (the wire default for a
    //   "normal" frame/section — see DeltaSerializerV2 `coreBlendMode`) means NO
    //   isolation — children blend against the backdrop BENEATH the container
    //   (just recurse, each child carries its own blend). A REAL blend
    //   (multiply/screen/…) isolates the subtree into one unit that composites
    //   with that blend against the backdrop → a layer whose paint carries the
    //   Skia blend. `Normal` (byte 1) means ISOLATE-without-blend (a plain
    //   layer); the wire never produces it on a container today (normal →
    //   pass-through), so the explicit force-normal-isolation case is the
    //   DEFERRED model-change follow-up — but the dispatch below handles it
    //   correctly regardless (PassThrough → no layer; anything else → layer).
    //   For a LEAF, a real node-level blend likewise isolates it as a unit
    //   (leaf `Normal` → no layer; per-fill blends are already handled in B.3).
    //
    // INTERACTION: opacity < 1 AND a real blend ⇒ ONE combined layer carrying
    // both the alpha and the blend on its paint (never two stacked layers).
    //
    // CONTAINER DEFINITION (cross-link — keep consistent): here "container" =
    // a node WITH children (structural). The wire's container→pass-through
    // blend mapping (`DeltaSerializerV2.coreBlendMode`) defines it by KIND
    // (frame || section) instead. The two converge today (only frame/section
    // hold children), but if a new container KIND is added it must be reflected
    // in BOTH places — `coreBlendMode`'s kind list AND any kind-specific
    // container logic here — or a "normal" container would isolate-instead-of-
    // pass-through (or vice versa).
    let node_scope = prepare_node_scope(
        pass,
        s,
        effective_source,
        canonical_eff,
        world_opacity,
        captures_source,
    );
    let body_opacity = node_scope.body_opacity;
    let child_opacity = body_opacity;
    let aabb = world_matrix.map_rect(node_scope.body_rect).0;
    let intersects = rects_touch(aabb, pass.tile_world);

    // SHADOW LOD (per-effect, device-size): drop/inner/text shadows paint when the
    // global `show_shadows` flag is on (normal zoom) OR — the fix — when THIS shape's
    // shadow is still perceptible by its OWN footprint far zoomed out. A tiny shadow
    // drops below the global threshold (perf); a big shadow (huge spread/blur on a
    // dot) keeps painting, because a global zoom flag can't see that its cast is
    // still large on screen. Deterministic in (shadow size, factor) — no motion
    // state, so a cached tile is always correct at rest.
    let shadows_visible = node_scope.shadows_visible;

    let clips = node_scope.clips;

    // EARLY-OUT: a clipping frame whose mapped AABB misses the tile bounds its
    // ENTIRE subtree (children are clipped to the body, which is a subset of
    // the reach-inflated AABB; the frame's OWN stroke/shadow overhang is
    // inside the inflation), so nothing inside can paint into this tile —
    // skip the recursion.
    if clips && !intersects {
        return Ok(None);
    }

    // PROGRAM EFFECTS: drawn from a node-local image of the subtree, in place
    // of painting it (see `program_effect`).
    if !captures_source {
        if let Some(result) = super::program_effect::paint_through_program_effects(
            canvas,
            pass,
            s,
            &eff,
            &world_matrix,
            &node_scope,
            depth,
            active,
        ) {
            return result.map(|()| None);
        }
    }

    if !active.enter(id) {
        return Err(PaintWalkError::Cycle);
    }
    let mut walk_error = None;

    // Enter the node's coordinate space. The canvas already carries the tile
    // transform (and the ancestors' matrices, concat'd by the recursion), so
    // CONCAT — never set_matrix — preserves it.
    canvas.save();
    canvas.concat(&local);
    let opacity_layer = begin_reveal_opacity(canvas, reveal);

    // GROUP COMPOSITION LAYER (C.4 — D2/D4): pushed OUTSIDE the blur layer so a
    // group's opacity/blend applies to the FINAL (already-blurred) result. One
    // layer carries both the alpha and any real blend.

    // LAYER BLUR (C.1): one save_layer per visible blur effect, wrapping the
    // node's whole scope — shadows, body, and children (see the module's
    // blur-children decision).
    // Pushed even when the body misses the tile — a child inside the tile
    // must still paint blurred. NOT LOD-gated (blur ≠ shadow). Counted into the
    // same per-frame save_layer tally as the D2/D4 layers (step 1b telemetry).
    //
    // BAKE-TOGETHER (audit BLOK 4 / P4): effects paint LIVE into every tile —
    // INCLUDING in fast-mode. The tile bake writes the CACHE, so dropping the
    // filter here would bake an effect-less tile that persists until the settle
    // re-bake → the "blur, no blur" flicker on every pan/zoom. The filter runs
    // inside the bleed scratch (`bake_tile_with_bleed`), so it samples neighbor
    // pixels across the tile edge and the result is seam-free; cached tiles then
    // hold the FINAL pixels, so a static view pays zero filter work.

    // LAYER-ALLOCATION BOUNDS: a leaf (no children) or a CLIPPING frame cannot
    // paint outside its box + painted reach (strokes, shadows, the blur's own
    // 3σ write extent — all folded into `painted_outset`), so the blur layer
    // allocates shape-sized instead of scratch-sized (the measured 91×-plain
    // cost of unbounded per-shape layers on dense fields). Open containers
    // (children may overflow) keep the unbounded layer.
    // LEAF-SOLID FUSION (see fused_leaf_blur_sigma): the common blurred-chip
    // case skips the save_layer entirely — the σ rides the fill paint as a
    // mask or image filter (exact coverage-color relation for solid fills).
    let fused_blur = node_scope.fused_blur;
    let layers = node_scope.begin_layers(canvas, pass, || Some(s), &eff);

    if intersects {
        paint_body(
            canvas,
            pass,
            s,
            source,
            eff,
            body_opacity,
            shadows_visible,
            fused_blur,
            world_matrix,
            depth,
            active,
            &mut walk_error,
        );
    }

    // Frame clip: pushed inside this node's matrix scope, so it rotates WITH
    // the frame and bounds the subtree (popped by the restore below).
    //
    // C.3 (re-baseline, matrix §5 — clip through the shared silhouette, rounded
    // + squircle corners): route the clip through the SAME `geometry::silhouette` the fills use,
    // instead of a bare `clip_rrect`/`clip_rect`. This fixes today's TS bug
    // where `ClipRegion` masks the child container with a SHARP rect
    // (`traits/ClipRegion.ts:25` is `rect(0,0,w,h)` — radii ignored), AND adds
    // squircle clipping that `clip_rrect` could never express (it has no
    // cornerSmoothing channel). The silhouette reads the gesture-effective
    // `eff` (live size during a resize) and already applies the shared
    // corner budget. For a radius-0 frame `silhouette` returns a plain rect path
    // — `clip_path` over a rect path is equivalent to `clip_rect`, so radius-0
    // clipping (the tile_paint golden's frame) stays binary-identical. AA on
    // the clip remains anti-aliased.
    node_scope.clip_children(canvas);

    let children = pass
        .relevant
        .map_or_else(|| pass.pool.children_of(id), |tree| tree.children_of(id));
    for &child in children {
        // SUB-PIXEL LEAF SKIP (8c.2 — geometry LOD): drop a LEAF child whose
        // painted device footprint is below one device pixel at the current
        // scale·dpr. Skipped BEFORE descending, so the child is never visited
        // (paint_walk_nodes drops too). Leaf-only — a sub-pixel container may
        // hold larger descendants, so `is_subpixel_leaf` returns false for it and
        // the recursion proceeds. Per-frame + scale-driven ⇒ the leaf paints
        // again on zoom-in. See the module SUB-PIXEL NODE SKIP note.
        if let Some(child_shape) = pass.pool.get(child) {
            if is_subpixel_leaf(child_shape, pass.pool, pass.factor) {
                continue;
            }
        }
        // `child_opacity` == `body_opacity`: when a D2 alpha layer wraps this
        // subtree, children paint at the ancestor opacity (the layer applies
        // s.opacity once on the flattened group), so overlapping children no
        // longer multiply their alphas independently — that's the flatten.
        if let Err(error) = paint_subtree(
            canvas,
            pass,
            child,
            &world_matrix,
            child_opacity,
            depth + 1,
            active,
        ) {
            walk_error.get_or_insert(error);
            break;
        }
    }

    // INNER SHADOWS (C.2): OVER the body AND over the children — TS parity:
    // applyEffects.ts APPENDS each innerShadow container via addChild, so it
    // lands after the graphics AND after ClipRegion's childContainer (a
    // frame's children) — see the effects.rs EFFECT ORDER note. Still inside
    // this node's matrix scope (local space) and inside any clip pushed above,
    // so the SrcIn-clipped shadow can't escape the silhouette. LOD-gated on the
    // same `show_shadows` flag as drops (inner shadows are shadows — matrix:
    // "drop/inner znikają, blur zostaje"). Painted only when this node's own
    // body is in the tile (`intersects`) — the inner shadow is the shape's own
    // silhouette, never a child's. A non-slice kind only (slices are markers).
    // Renders in fast-mode too — a cached tile must carry its inner shadow.
    // Pop the blur layers (each restore composites one blurred layer), then the
    // group composition layer (D2/D4 — composites the flattened/blended unit),
    // then the node's matrix/clip scope.
    let captured_group =
        node_scope.finish_layers(canvas, &s.kind, || Some(s), &eff, intersects, layers);
    if opacity_layer {
        canvas.restore();
    }
    canvas.restore();
    active.leave(id);
    walk_error.map_or_else(|| Ok(captured_group), Err)
}

pub(super) fn begin_reveal_opacity(
    canvas: &Canvas,
    reveal: Option<&crate::scene::chrome_state::ChromeSceneReveal>,
) -> bool {
    let Some(reveal) = reveal.filter(|reveal| reveal.opacity < 1.) else {
        return false;
    };
    let mut paint = Paint::default();
    paint.set_alpha_f(reveal.opacity);
    canvas.save_layer(&skia_safe::canvas::SaveLayerRec::default().paint(&paint));
    true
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
    let [l, t, r, b] = resolved_painted_outset_per_side(pass.pool, cull_shape);
    let [bl, bt, br, bb] = if matches!(s.kind, Kind::Text) {
        text_paint_extent(s.text.as_ref(), eff.w, eff.h, pass.text_layout.layout(s.id))
    } else {
        [0., 0., eff.w, eff.h]
    };
    let clips = matches!(s.kind, Kind::Frame) && s.clip_content;
    let fused_blur = if captures_source {
        None
    } else {
        fused_leaf_blur_sigma(s, is_container)
    };
    let blur_bounds = if !is_container || clips {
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
    }
}

/// Intrinsic local drawing shared by ordinary traversal and retained bodies.
/// Placement, ancestor clipping, group isolation and descendant scopes belong
/// to the caller. The instance branch still uses the ordinary occurrence walk.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_body(
    canvas: &Canvas,
    pass: &PaintPass,
    s: &crate::scene::shape::Shape,
    source: &crate::scene::shape::Shape,
    eff: crate::scene::modifiers::EffectiveLocal,
    body_opacity: f32,
    shadows_visible: bool,
    fused_blur: Option<f32>,
    world_matrix: Matrix,
    depth: usize,
    active: &mut ActivePath,
    walk_error: &mut Option<PaintWalkError>,
) {
    let id = s.id;
    // PAINT BREAKDOWN: this node paints its body into this tile — tally its kind.
    bump_paint_kind(&s.kind);
    if matches!(s.kind, Kind::Slice) {
        // SLICE (B.6): a dedicated marker pass INSTEAD of fills/strokes —
        // the dashed outline is an internal painting rule (the wire sends
        // no fills/strokes for slices; any that arrive are ignored). A
        // slice paints no effects either — it's a marker.
        if pass.paint_slice_guides {
            draw_slice_marker(
                canvas,
                &eff,
                body_opacity,
                pass.screen_scale,
                !pass.fast_mode,
            );
        }
    } else {
        // Drop shadows UNDER the body (TS parity: shadow containers sit
        // before the main graphics), LOD-gated. InnerShadow (C.2) and
        // BackgroundBlur (C.6) are skipped inside.
        // OPACITY: `body_opacity` — the ancestor accumulation WITHOUT this
        // node's own factor when a D2 alpha layer is consuming it (the
        // layer applies s.opacity once on the flattened result), else the
        // full per-drawable chain (`next_opacity`).
        // Drop shadows render in the bake REGARDLESS of fast-mode — a cached tile
        // must be full-fidelity, else a gesture bakes a shadow-less tile that
        // persists until settle (the flicker). `shadows_visible` (per-effect LOD)
        // gates it: painted while the global flag is on OR this shadow's own cast
        // is still big on screen (a huge shadow on a dot stays far zoomed out).
        if shadows_visible {
            draw_effects_at(canvas, s, &eff, EffectScope::UnderBody, body_opacity);
        }
        // BACKGROUND BLUR: frost what is ALREADY on this surface beneath the
        // node, then paint the body into that layer. The walk reaches this
        // node only after everything behind it is painted, so the blur input
        // is simply the surface — no screen-space pass, no separate bucket,
        // and identical in a tile, a variant snapshot and an export. Pushed
        // AFTER the drop shadows (a shadow is cast ONTO the backdrop, so
        // clipping it to the silhouette would erase it) and popped BEFORE the
        // children (they sit sharp on top of the frost, not blurred by it).
        // σ shares the layer-blur cap so it can never sample past the bleed
        // margin this tile actually baked.
        let frost_layers = push_effect_layers_at(
            canvas,
            s,
            &eff,
            EffectScope::BehindBody,
            pass.blur_sigma_cap,
            None,
        );
        // ONE layer, whatever the restore depth. `push_background_blur`
        // returns 2 because the caller must restore a clip as well, but the
        // budget this feeds measures heavy GPU filter passes — charging the
        // clip as a second one would halve how many tiles a frame bakes for
        // every frosted node.
        bump_save_layer_count(u32::from(frost_layers > 0));
        // IMAGE (C.5): an image node paints its decoded asset (or the gray
        // placeholder when unregistered) UNDER its fills/strokes — TS
        // parity: ImageLoader adds the sprite, then `drawFillsAndStrokes`
        // paints over it. The asset resolves via `pass.images`; fit + mask
        // + mipmaps live in `render/images.rs`.
        if matches!(s.kind, Kind::Image) {
            if let Some(image) = &s.image {
                draw_image(
                    canvas,
                    ImageDraw {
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
        // INSTANCE (C.7, §14.5 + BLOK 4 / P7): an instance paints its active
        // variant's SNAPSHOT when the pre-pass baked one (a variant referenced
        // by ≥ VARIANT_SNAPSHOT_MIN_INSTANCES visible instances — the
        // paint-once/blit-many win), at the instance ORIGIN at the variant's
        // natural size (TS parity: InstanceRenderer puts a Sprite of the
        // variant texture at the instance's childContainer (0,0)).
        //
        // INLINE FALLBACK (P7): below the promotion threshold (a component
        // used once or twice — the common real-doc case) the variant subtree
        // paints DIRECTLY into the tile: always sharp at any zoom (no
        // stepped-snapshot softness — the C.7 zoom-flat blur), no snapshot
        // VRAM, and nested instances now RESOLVE (each paints via its own
        // snapshot-or-inline instead of the v1 not-recursed gap). The base
        // transform shares source-pose cancellation with the snapshot path:
        // source X/Y/rotation do not place instance content. The subtree
        // walks with `relevant: None` — the variant's nodes live at THEIR
        // world position in the grid, so the tile's candidate set can't prune
        // them (the per-node AABB∩tile cull still applies via the matrices).
        // A missing/unresolved variant paints nothing.
        // An instance has no own fills/strokes/effects/children (a frame with
        // the `instance` component carries none on the wire), so the fill/
        // stroke passes below are no-ops and the child loop is empty.
        if matches!(s.kind, Kind::Instance) {
            // CP-E — INSTANCE-SWAP. When this instance is painted INSIDE an
            // outer instance's subtree (`pass.overrides` set) AND it binds its
            // `mainComponent` (slot 2) to a swap def the outer instance
            // overrides, repoint to the target componentSet's default variant —
            // the SAME override lens B.1a uses for `visible`, extended from
            // "hide a child" to "swap a child's identity". Outside an instance
            // scope, or with no swap override, `swapped` is `None` and the
            // effective variant is the instance's own `instance_variant` —
            // UNCHANGED (the un-swapped path is byte-identical to before).
            let swapped = pass.overrides.and_then(|ov| {
                source
                    .component_prop_refs
                    .and_then(|refs| refs[2])
                    .and_then(|swap_def| ov.resolve_swap(swap_def))
            });
            if let Some(variant) = swapped.or(s.instance_variant) {
                // B.1a — the RESOLVED-instance snapshot key: (variant, props_hash).
                // The pre-pass computed `props_hash` (a stable digest of the
                // REFERENCED value subset) and the walk reads it back so the
                // lookup key matches the bake key exactly. `props_hash == 0` is
                // the zero-override shared-per-variant snapshot (common case).
                let props_hash = pass.instances.props_hash(id);
                if let Some(snapshot) = (pass.overrides.is_none() && pass.scene_reveals.is_empty())
                    .then(|| {
                        pass.instances
                            .resolved_instance_snapshot(variant, props_hash)
                    })
                    .flatten()
                {
                    draw_instance(canvas, Some(snapshot), body_opacity);
                } else if let Some(v) = pass.pool.get(variant) {
                    // INLINE FALLBACK (below the snapshot promotion threshold):
                    // walk the variant subtree live THROUGH this instance's
                    // override lens, so a per-instance-hidden child is skipped.
                    // `component_props` present ⇒ build the lens; absent ⇒ None
                    // (renders the variant as-is, exactly as before B.1a).
                    let overrides = OverrideContext::for_nested_instance(
                        s,
                        source,
                        source.id,
                        variant,
                        pass.overrides,
                    );
                    // Source placement is editor geometry, not instance content.
                    let effective_variant = pass.modifiers.effective_local(v);
                    let source_base = instance_source_pose_base_matrix(&effective_variant);
                    canvas.save();
                    canvas.concat(&source_base);
                    let inline_parent = world_matrix * source_base;
                    let inline_pass = PaintPass {
                        relevant: None,
                        overrides: overrides.as_ref(),
                        ..*pass
                    };
                    if let Err(error) = paint_subtree(
                        canvas,
                        &inline_pass,
                        variant,
                        &inline_parent,
                        body_opacity,
                        depth + 1,
                        active,
                    ) {
                        walk_error.get_or_insert(error);
                    }
                    canvas.restore();
                }
            }
        }
        // GRADIENT LOD (per-effect, device-size): flatten a gradient to a solid
        // ONLY when the shape it fills is a near-dot on screen (its ramp is then
        // imperceptible AND there are the most of them → the batchable-solid win).
        // Deterministic in (size, factor) — no motion-state input, so a cached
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
            // FAST-MODE (B1): edge AA off while moving; on at rest so goldens stay
            // byte-identical.
            !pass.fast_mode,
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
        // this tile by the canvas — it does NO layout (the speed mechanism).
        // A miss (not yet laid out / greeked this frame) paints nothing.
        // Drawn in node-local space, like fills (the world matrix is on the
        // canvas). `v_offset` is the vertical-align shift — 0.0 in B.1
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
            // Text always renders real glyphs at every zoom — there is NO
            // greek-bar fallback (it read as an ugly solid box; reference
            // renderers keep real text instead) and NO sub-pixel LOD cull. At
            // extreme zoom-out a glyph just collapses into a cheap sub-pixel
            // smudge (Skia clips it) — never a box. A cache miss (text not laid
            // out yet) simply paints nothing.
            // CP-D — TEXT (characters). Inside an instance's variant subtree
            // (`pass.overrides` set), a text node whose `characters` ref
            // (slot 1) resolves an override STRING re-lays-out that string in
            // the node's BASE STYLE — baked by the render pre-pass, keyed by
            // `(id, override_text_hash)`. Paint THAT layout instead of the
            // node's own. Any miss — no override lens (ordinary text), an
            // un-overridden instance (`resolve_text` → None), a base style the
            // node lacks (override not baked), or the snapshot path (never bakes
            // override text) — falls back to `layout(id)` (the node's own base
            // text). So the un-overridden path is byte-identical to before.
            let cached = pass
                .overrides
                .and_then(|ov| {
                    let definition = s.component_prop_refs.and_then(|refs| refs[1]);
                    let text = s.text.as_ref()?;
                    let (box_w, box_h) =
                        effective_layout_box(text.auto_resize, (eff.w, eff.h), None);
                    let source = ov.text_source(id, definition);
                    let key = OccurrenceTextLayoutKey::new(
                        source.revision(pass.pool, id),
                        source,
                        box_w,
                        box_h,
                        text_stroke(s.strokes.as_slice()),
                    ).with_paint_box(eff.w, eff.h);
                    pass.text_layout.layout_override(id, key)
                })
                .or_else(|| pass.text_layout.layout(id));
            if let Some(cached) = cached {
                // Vertical-align shift (B.7) — CHEAP, computed here per frame,
                // NO layout (reads the cached `total_height`).
                // Use the EFFECTIVE box height (`eff.h`, modifier-aware) — the
                // same height the cached layout keyed on — so centering tracks a
                // live resize gesture instead of lagging on the committed `s.h`.
                // At rest `eff.h == s.h`, so goldens are unchanged.
                // Shared with `text_paint_extent`: the region the tile index and
                // the cull cover has to be where these very glyphs are drawn.
                let v_offset = text_vertical_offset(s.text.as_ref(), eff.h, cached.total_height);
                // TEXT DROP SHADOW (B.9): a text node's `silhouette` is None,
                // so `draw_drop_shadows` (above) casts nothing for it — the
                // shadow of TEXT is the shadow of its GLYPHS. `paint_text_shadows`
                // re-paints the cached paragraphs through a `drop_shadow_only`
                // image-filter layer so the blurred + offset glyph silhouette
                // lands UNDER the fill/stroke glyphs. LOD-gated like every
                // other drop shadow (`shadows_visible`). Renders in fast-mode too —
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
        // Strokes after fills (TS parity — see the module PAINT SCOPE
        // note), and BEFORE the frame clip below: a frame's own stroke
        // straddles its outline, so clipping it to its own bounds would
        // halve it.
        // FAST-MODE (B1): stroke edge AA off while moving (matches the fill pass).
        draw_shape_strokes(
            canvas,
            s,
            &eff,
            body_opacity,
            flatten_gradient,
            !pass.fast_mode,
        );
        for _ in 0..frost_layers {
            canvas.restore();
        }
        // The CSS position for an inset shadow: above the body, below the
        // descendants. Unoccupied today — our inner shadow sits at
        // `OverSubtree` — and present so that moving it is a change to the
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
