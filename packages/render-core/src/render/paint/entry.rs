//! Tile-paint + variant-snapshot entry points: build the `PaintPass`, set up the
//! world→tile-device transform (or the snapshot base matrix), and drive the
//! roots→children walk.

use std::collections::HashSet;
use std::ops::Range;

use skia_safe::{Canvas, Color, Matrix, Rect};

use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::lod::{path_simplify_threshold, LodFlags};
use crate::render::programs::ProgramProvider;
use crate::render::text::TextLayoutProvider;
use crate::render::transform::local_matrix;
use crate::render::viewport::Viewport;
use crate::scene::component_set::has_wrapper;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{BlendMode, Paint};
use crate::scene::shape::Kind;
#[cfg(not(feature = "blood"))]
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{ShapeSource, ShapesPool, ROOT_PARENT};
use crate::scratch::{scratch_pool, Recycled, Reusable};
use crate::tiles::grid::{Tile, TILE_SIZE};

use super::cull::is_subpixel_leaf;
#[cfg(not(feature = "blood"))]
use super::cull::rects_touch;
use super::walk::{paint_subtree, ActivePath, PaintWalkError, RootPaintScope};
use super::PaintPass;

#[cfg(feature = "blood")]
#[path = "entry_blood.rs"]
mod blood;

#[cfg(feature = "blood")]
#[path = "region_blood.rs"]
mod region_blood;

pub(crate) struct ViewportPaintPlan {
    tree: Recycled<super::tree::PaintTree>,
    /// World-space padding matching the admitted blur sampling region.
    pub(crate) sampling_outset: f32,
    retained: std::cell::RefCell<super::retained::RetainedProgramCache>,
    painted_reveal: std::cell::Cell<bool>,
}

impl ViewportPaintPlan {
    pub(crate) fn new(relevant: &HashSet<u32>, pool: &ShapesPool) -> Self {
        Self {
            tree: super::tree::PaintTree::for_viewport(relevant, pool),
            sampling_outset: 0.,
            retained: Default::default(),
            painted_reveal: std::cell::Cell::new(false),
        }
    }

    /// The plan groups children in authored order. Look up the sibling slot
    /// without retaining a second copy of the entire viewport membership set.
    pub(crate) fn contains(&self, id: u32, pool: &ShapesPool) -> bool {
        let Some((parent, order)) = pool.child_order(id) else {
            return false;
        };
        self.tree
            .children_of(parent)
            .binary_search_by_key(&order, |&child| {
                pool.child_order(child).expect("current paint tree").1
            })
            .is_ok()
    }

    /// See `RetainedProgramCache::keep_across_edit`.
    pub(crate) fn keep_across_edit(
        &mut self,
        previous: u64,
        current: u64,
        ids: impl IntoIterator<Item = u32>,
    ) {
        self.retained
            .get_mut()
            .keep_across_edit(previous, current, ids);
    }

    /// Replace `older` for the same viewport owner. Its traversal is rebuilt
    /// here; its recorded bodies are reused where their inputs are unchanged.
    pub(crate) fn adopt_retained(&mut self, older: Self) {
        self.retained.get_mut().adopt(older.retained.into_inner());
    }

    /// What these nodes draw changed, new paragraphs for a text node, while
    /// their place in the scene did not. The traversal plan stands; only their
    /// recorded bodies are recorded again.
    pub(crate) fn invalidate_bodies(&self, ids: impl IntoIterator<Item = u32>) {
        self.retained.borrow_mut().invalidate_bodies(ids);
    }
}

/// The immutable, authored-order traversal plan for one tile region. Building
/// the induced tree is CPU work proportional to the relevant set, so resumable
/// painting keeps this plan across slices instead of rebuilding it per frame.
pub(crate) struct RegionPaintPlan {
    buffers: Recycled<RegionPlanBuffers>,
}

#[derive(Default)]
struct RegionPlanBuffers {
    tree: super::tree::PaintTree,
    ancestors: Vec<RegionAncestor>,
    units: Vec<RegionPaintUnit>,
}

impl Reusable for RegionPlanBuffers {
    fn reset(&mut self) {
        self.tree.reset();
        self.ancestors.clear();
        self.units.clear();
    }
    fn retained(&self) -> usize {
        self.tree
            .retained()
            .max(self.ancestors.capacity())
            .max(self.units.capacity())
    }
}

scratch_pool!(REGION_PLANS: RegionPlanBuffers);
#[cfg(not(feature = "blood"))]
scratch_pool!(REGION_PENDING: Vec<RegionPlanStep>);

#[cfg(not(feature = "blood"))]
enum RegionPlanStep {
    Visit(u32, Option<usize>),
    Paint(RegionPaintUnit),
}

struct RegionPaintUnit {
    ancestor: Option<usize>,
    target: u32,
    scope: RootPaintScope,
    native_filters: bool,
}

struct RegionAncestor {
    id: u32,
    parent: Option<usize>,
    #[cfg(not(feature = "blood"))]
    native_filters: bool,
    #[cfg(not(feature = "blood"))]
    depth: usize,
    #[cfg(not(feature = "blood"))]
    world: Matrix,
}

// Every slice reopens its ancestor scopes. Keep the extra work introduced by
// splitting a painted frame bounded even in deeply nested documents.
const MAX_PAINTED_FRAME_SCOPE_DEPTH: usize = 16;

impl RegionPaintPlan {
    #[cfg(test)]
    pub(crate) fn new(relevant: &HashSet<u32>, pool: &ShapesPool) -> Self {
        Self::build(relevant, pool, true, None)
    }

    pub(crate) fn for_tile(
        relevant: &HashSet<u32>,
        pool: &ShapesPool,
        modifiers: &Modifiers,
        origin: Tile,
        dimensions: (u32, u32),
        margin_px: i32,
        factor: f32,
    ) -> Self {
        let pixel = 1.0 / factor;
        let world = region_world(origin, dimensions, margin_px, factor).with_outset((pixel, pixel));
        Self::build(relevant, pool, true, Some((world, modifiers)))
    }

    fn build(
        relevant: &HashSet<u32>,
        pool: &ShapesPool,
        split_solid_frames: bool,
        clipping: Option<(Rect, &Modifiers)>,
    ) -> Self {
        let mut buffers = REGION_PLANS.acquire();
        buffers.tree.rebuild(relevant, pool);
        #[cfg(feature = "blood")]
        region_blood::build(&mut buffers, pool, split_solid_frames, clipping);
        #[cfg(not(feature = "blood"))]
        Self::build_reference(&mut buffers, pool, split_solid_frames, clipping);
        Self { buffers }
    }

    #[cfg(not(feature = "blood"))]
    fn build_reference(
        buffers: &mut RegionPlanBuffers,
        pool: &ShapesPool,
        split_solid_frames: bool,
        clipping: Option<(Rect, &Modifiers)>,
    ) {
        let RegionPlanBuffers {
            tree,
            ancestors,
            units,
        } = buffers;
        let mut pending = REGION_PENDING.acquire();
        pending.extend(
            tree.children_of(ROOT_PARENT)
                .iter()
                .rev()
                .map(|&id| RegionPlanStep::Visit(id, None)),
        );
        while let Some(step) = pending.pop() {
            let (id, ancestor) = match step {
                RegionPlanStep::Visit(id, ancestor) => (id, ancestor),
                RegionPlanStep::Paint(unit) => {
                    units.push(unit);
                    continue;
                }
            };
            let children = tree.children_of(id);
            let parent = ancestor.map(|index| &ancestors[index]);
            let native_filters = parent.is_none_or(|parent| parent.native_filters);
            let depth = parent.map_or(0, |parent| parent.depth + 1);
            let can_split_body = split_solid_frames && depth < MAX_PAINTED_FRAME_SCOPE_DEPTH;
            let shape = pool.get(id);
            let sliceable = shape.filter(|shape| {
                (native_filters || can_split_body)
                    && sliceable_container(shape, children, can_split_body)
            });
            let Some(shape) = sliceable else {
                units.push(RegionPaintUnit {
                    ancestor,
                    target: id,
                    scope: RootPaintScope::Complete,
                    native_filters,
                });
                continue;
            };
            let draw_body = !shape.fills.is_empty();
            let mut world = Matrix::new_identity();
            if let Some((tile_world, modifiers)) = clipping {
                let local = modifiers.effective_local(shape);
                world = parent.map_or(world, |parent| parent.world) * local_matrix(&local);
                // A painted frame used to cull every nested clipping scope in
                // the same walk. Do that before generating units for its children.
                if (draw_body || !native_filters) && shape.kind == Kind::Frame && shape.clip_content
                {
                    let bounds = world.map_rect(Rect::from_wh(local.w, local.h)).0;
                    if !rects_touch(bounds, tile_world) {
                        continue;
                    }
                }
            }
            if draw_body {
                units.push(RegionPaintUnit {
                    ancestor,
                    target: id,
                    scope: RootPaintScope::BodyOnly,
                    native_filters: false,
                });
            }
            if has_wrapper(pool, shape) {
                // The stack visits the children first. Keeping the wrapper in
                // its own unit preserves both authored order and the tile's
                // per-unit work budget for large sets.
                pending.push(RegionPlanStep::Paint(RegionPaintUnit {
                    ancestor,
                    target: id,
                    scope: RootPaintScope::ComponentSetOutline,
                    native_filters,
                }));
            }

            let next_ancestor = ancestors.len();
            ancestors.push(RegionAncestor {
                id,
                parent: ancestor,
                // Children that used to paint inside an atomic frame keep its
                // Skia filter route and the region's blur extent.
                native_filters: native_filters && !draw_body,
                depth,
                world,
            });
            pending.extend(
                children
                    .iter()
                    .rev()
                    .map(|&child| RegionPlanStep::Visit(child, Some(next_ancestor))),
            );
        }
    }

    pub(crate) fn unit_count(&self) -> usize {
        self.buffers.units.len()
    }

    fn write_ancestors(&self, mut ancestor: Option<usize>, output: &mut Vec<u32>) {
        output.clear();
        while let Some(index) = ancestor {
            let entry = &self.buffers.ancestors[index];
            output.push(entry.id);
            ancestor = entry.parent;
        }
        output.reverse();
    }
}

/// A pass-through scope can restore after its own static background and resume
/// later with its children under the same transform and clip. Composited scopes
/// still own an uninterrupted subtree.
#[cfg(not(feature = "blood"))]
fn sliceable_container(shape: &Shape, children: &[u32], split_solid_frames: bool) -> bool {
    shape.visible
        && !children.is_empty()
        && matches!(shape.kind, Kind::Frame | Kind::Section | Kind::Group)
        && shape.opacity == 1.0
        && shape.blend_mode == BlendMode::PassThrough
        && (shape.fills.is_empty()
            || (split_solid_frames
                && shape
                    .fills
                    .iter()
                    .all(|fill| matches!(fill.paint, Paint::Solid { .. }))))
        && shape.strokes.is_empty()
        && shape.effects.is_empty()
        && shape.image.is_none()
        && shape.text.is_none()
        && shape.instance_variant.is_none()
}

fn region_unit_at(
    plan: Option<&RegionPaintPlan>,
    pool: &dyn ShapeSource,
    index: usize,
    ancestors: &mut Vec<u32>,
) -> (u32, RootPaintScope, bool) {
    if let Some(plan) = plan {
        let unit = &plan.buffers.units[index];
        plan.write_ancestors(unit.ancestor, ancestors);
        (unit.target, unit.scope, unit.native_filters)
    } else {
        ancestors.clear();
        (
            pool.children_of(ROOT_PARENT)[index],
            RootPaintScope::Complete,
            true,
        )
    }
}

/// Paint one tile of the scene into `canvas`.
///
/// Clears the tile to transparent, sets up the world→tile-device transform
/// (`translate(-tile_origin) ∘ scale(scale·dpr)`, NO pan), then walks the pool
/// roots→children DFS painting each shape's fill list (composing each shape's
/// WORLD matrix hierarchically (D10) from its ancestors' local matrices + the
/// `modifiers` drag overlay) gated by mapped-AABB intersection with the tile
/// and honoring frame `clip_content`. The LOD flags (`solid_fills`,
/// `show_shadows`, greeking) are HELD: computed once per frame in `render()`
/// with hysteresis (matrix §14: Rust-owned) and threaded in via `lod`, so a
/// scale jittering at a threshold doesn't flip them per frame.
///
/// TILE-LOCAL WALK (C.8): `relevant` is the prune set (`grid.ids_in(tile)` ∪
/// ancestors; see `relevant_ids_for_tile`); the DFS only descends into subtrees
/// containing a candidate, so per-tile cost stops scaling with total scene size.
/// `None` walks the full pool (the pre-C.8 behavior; used by the unit tests,
/// which have no grid). The per-node DRAW gate (reach-inflated AABB ∩ tile) is
/// unchanged, so pruning is a pure optimization: same pixels, fewer visits.
#[allow(clippy::too_many_arguments)]
pub fn paint_tile(
    canvas: &Canvas,
    tile: Tile,
    margin_px: i32,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    relevant: Option<&HashSet<u32>>,
) {
    paint_region(
        canvas,
        tile,
        1,
        1,
        margin_px,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        relevant,
    );
}

/// Paint one rectangular group of adjacent tile cells in a single ordered
/// scene walk. The ordinary tile path calls this with 1×1; the production
/// scheduler uses 2×2 for complete blur-bearing groups so effects crossing an
/// internal tile edge are built and evaluated once.
///
/// Keeping the transform anchored to the top-left tile makes the pixels in
/// every TILE_SIZE² sub-rect directly sliceable into the existing tile cache.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_region(
    canvas: &Canvas,
    origin_tile: Tile,
    tiles_w: u32,
    tiles_h: u32,
    margin_px: i32,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    relevant: Option<&HashSet<u32>>,
) {
    // A synchronous paint can keep each filled frame's clip open across all its
    // children. Only continuations need to reopen it at authored-unit boundaries.
    let plan = relevant.map(|ids| RegionPaintPlan::build(ids, pool, false, None));
    paint_region_root_slice(
        canvas,
        origin_tile,
        tiles_w,
        tiles_h,
        margin_px,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        plan.as_ref(),
        0..usize::MAX,
        u32::MAX,
        true,
    );
}

/// Paint an authored-order slice of the region's independent work units. The caller
/// owns the lifetime of `plan` and the backing surface. Passing `clear = true`
/// starts a fresh region; later slices use `false` and accumulate onto the same
/// surface. Units can include a pass-through container's static background and
/// the children it clips. Every unit restores its canvas scope before yielding.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_region_root_slice(
    canvas: &Canvas,
    origin_tile: Tile,
    tiles_w: u32,
    tiles_h: u32,
    margin_px: i32,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    plan: Option<&RegionPaintPlan>,
    unit_range: Range<usize>,
    max_save_layers: u32,
    clear: bool,
) -> usize {
    paint_region_root_slice_inner(
        canvas,
        origin_tile,
        tiles_w,
        tiles_h,
        margin_px,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        plan,
        unit_range,
        max_save_layers,
        clear,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_region_root_slice_with_effects(
    canvas: &Canvas,
    origin_tile: Tile,
    tiles_w: u32,
    tiles_h: u32,
    margin_px: i32,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    plan: Option<&RegionPaintPlan>,
    unit_range: Range<usize>,
    max_save_layers: u32,
    clear: bool,
    ctx: &mut skia_safe::gpu::DirectContext,
    executor: &mut dyn crate::render::effects::executor::EffectExecutor,
) -> usize {
    paint_region_root_slice_inner(
        canvas,
        origin_tile,
        tiles_w,
        tiles_h,
        margin_px,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        plan,
        unit_range,
        max_save_layers,
        clear,
        Some((ctx, executor)),
    )
}

#[allow(clippy::too_many_arguments)]
fn paint_region_root_slice_inner(
    canvas: &Canvas,
    origin_tile: Tile,
    tiles_w: u32,
    tiles_h: u32,
    margin_px: i32,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    plan: Option<&RegionPaintPlan>,
    unit_range: Range<usize>,
    max_save_layers: u32,
    clear: bool,
    filters: Option<(
        &mut skia_safe::gpu::DirectContext,
        &mut dyn crate::render::effects::executor::EffectExecutor,
    )>,
) -> usize {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileRaster,
    );

    debug_assert!(tiles_w > 0 && tiles_h > 0);
    let factor = viewport.factor();
    let (col, row) = origin_tile;

    // A fresh tile cell starts fully transparent so the compose blit composites
    // it over whatever is already on screen.
    if clear {
        canvas.clear(Color::TRANSPARENT);
    }

    canvas.save();
    // Map world → this tile's device cell. (No pan; see module note.)
    canvas.translate((-(col as f32) * TILE_SIZE, -(row as f32) * TILE_SIZE));
    canvas.scale((factor, factor));

    let pass = PaintPass {
        scene_reveals: None,
        pool,
        modifiers,
        // ADAPTIVE BLEED (P1): the cull rect covers the tile PLUS the bleed
        // margin; content in the margin band must paint into the scratch so
        // an edge-crossing layer blur samples it (margin 0 = the exact tile).
        tile_world: region_world(origin_tile, (tiles_w, tiles_h), margin_px, factor),
        factor,
        // HELD LOD flags (computed once per frame in `render()` WITH hysteresis,
        // see render/lod.rs). The held flags replace the old raw per-tile
        // `scale </>= threshold` checks so a flag flip is stable across the
        // dead-band (no shadow on↔off / glyphs↔bar thrash). Gradient flatten is NOT
        // among them. It is a per-shape, per-effect device-size decision in the
        // paint walk (`gradient_below_perceptible`), not a global zoom flag.
        // Drop/inner shadows draw when the held flag is on, off below. Layer blur
        // is NOT gated (changes the shape's own appearance: TS parity).
        // A single wide layer blur can capture its own source halo. Filters
        // that sample the scratch in place still need the margin/3 limit in
        // local units. Margin 0 is the uncapped direct path.
        isolate_wide_blurs: margin_px > 0,
        blur_sigma_cap: if margin_px > 0 {
            (margin_px as f32 / 3.0) / factor
        } else {
            f32::INFINITY
        },
        show_shadows: lod.show_shadows,
        screen_scale: viewport.scale,
        paint_slice_guides: true,
        paint_component_set_outlines: true,
        component_set_outline_trace: None,
        guide_backdrop: None,
        backdrop_capture: None,
        images,
        instances,
        relevant: plan.map(|plan| &plan.buffers.tree),
        text_layout,
        programs,
        // PATH GEOMETRY LOD (8c.3): derive the world-space doubled-area threshold
        // from the held `simplify_paths` flag + this frame's device factor. 0.0
        // when the flag is off (normal/golden zoom) → the fill silhouette draws
        // the full path. A snapshot bake passes `factor = bake_factor` (full
        // detail), so its variants never simplify.
        path_simplify_area: path_simplify_threshold(lod, factor),
        // INTERACTION FAST-MODE (B1): threaded from `render()`; true ONLY while a
        // pan/zoom/drag is in flight, so this tile's raster skips shadows/blur/AA.
        fast_mode,
        // B.1a, no override lens at the tile ROOT: an override context is entered
        // only INSIDE an instance's subtree (the walk's inline-instance branch) or
        // for a `snapshot_variant` bake. Ordinary tile content has no instance in
        // scope, so top-level nodes resolve no `visible` refs.
        overrides: None,
        program_content_root: None,
    };

    let unit_count = plan.map_or_else(
        || pool.children_of(ROOT_PARENT).len(),
        |plan| plan.buffers.units.len(),
    );
    let start = unit_range.start.min(unit_count);
    let end = unit_range.end.min(unit_count).max(start);
    let outlines = backdrop_outlines(pool, &pass);
    let prefix = |canvas: &Canvas, capture: &super::guide_backdrop::BackdropCapture| {
        paint_regular_units(
            canvas,
            &PaintPass {
                paint_component_set_outlines: false,
                backdrop_capture: Some(capture),
                ..pass
            },
            plan,
            0..end,
            u32::MAX,
        );
    };
    let backdrop = super::guide_backdrop::GuideBackdrop {
        prefix: &prefix,
        outlines: &outlines,
        pool,
    };
    let pass = PaintPass {
        guide_backdrop: (!outlines.is_empty()).then_some(&backdrop),
        ..pass
    };
    if let Some((ctx, executor)) = filters {
        let next = paint_filtered_units(
            canvas,
            &pass,
            plan,
            start..end,
            max_save_layers,
            ctx,
            executor,
        );
        canvas.restore();
        return next;
    }
    let next = paint_regular_units(canvas, &pass, plan, start..end, max_save_layers);
    canvas.restore();
    next
}

fn backdrop_outlines(
    pool: &ShapesPool,
    pass: &PaintPass<'_>,
) -> Vec<super::guide_backdrop::OutlineBounds> {
    if !pool.has_backdrop_or_spatial_filter() {
        return Vec::new();
    }
    let ids = || {
        pass.relevant.into_iter().flat_map(|tree| tree.ids()).chain(
            (pass.relevant.is_none())
                .then(|| pool.ids())
                .into_iter()
                .flatten(),
        )
    };
    let mut outlines = super::guide_backdrop::outline_bounds(pool, pass, ids());
    if !super::guide_backdrop::overlaps_a_backdrop(pool, pass, ids(), &outlines) {
        outlines.clear();
    }
    outlines
}

fn paint_regular_units(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    plan: Option<&RegionPaintPlan>,
    range: Range<usize>,
    max_save_layers: u32,
) -> usize {
    let identity = Matrix::new_identity();
    let cost_start = super::save_layer_count();
    // Reuse the path-local set and ancestor vector across authored units.
    let mut active = ActivePath::default();
    let mut ancestor_ids = crate::scratch::ID_VECS.acquire();
    let mut paint = |index| {
        let (root, root_scope, _) = region_unit_at(plan, pass.pool, index, &mut ancestor_ids);
        if pass.pool.get(root).is_some_and(|shape| {
            is_subpixel_leaf(
                shape,
                pass.pool,
                pass.factor,
                pass.modifiers,
                pass.text_layout,
            )
        }) {
            return false;
        }
        let _ = paint_region_unit(
            canvas,
            pass,
            &ancestor_ids,
            root,
            &identity,
            &mut active,
            root_scope,
        );
        debug_assert!(active.is_empty());
        true
    };
    let stopped = || pass.backdrop_capture.is_some_and(|capture| capture.done());
    #[cfg(not(feature = "blood"))]
    {
        let mut next = range.start;
        for index in range {
            if stopped() {
                break;
            }
            next = index + 1;
            if paint(index)
                && super::save_layer_count().saturating_sub(cost_start) >= max_save_layers
            {
                break;
            }
        }
        next
    }
    #[cfg(feature = "blood")]
    {
        blood::regular_units(
            range,
            Some((cost_start, max_save_layers)),
            stopped,
            |index| {
                if paint(index) {
                    blood::UnitResult::Drawn
                } else {
                    blood::UnitResult::Culled
                }
            },
        )
    }
}

fn region_world(
    (col, row): Tile,
    (width, height): (u32, u32),
    margin_px: i32,
    factor: f32,
) -> Rect {
    let inv = 1.0 / factor;
    Rect::new(
        col as f32 * TILE_SIZE * inv,
        row as f32 * TILE_SIZE * inv,
        (col as f32 + width as f32) * TILE_SIZE * inv,
        (row as f32 + height as f32) * TILE_SIZE * inv,
    )
    .with_outset((margin_px as f32 / factor, margin_px as f32 / factor))
}

fn paint_region_unit(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    ancestors: &[u32],
    target: u32,
    identity: &Matrix,
    active: &mut ActivePath,
    root_scope: RootPaintScope,
) -> Result<(), PaintWalkError> {
    let Some(scope) = super::filtered::UnitScope::new(pass, ancestors, identity) else {
        return Ok(());
    };
    scope.paint(canvas, pass, target, active, root_scope)
}

/// Paint the visible scene directly into the screen canvas in one ordered pass.
/// This is the coherent interactive path for a partial-root translation: unlike
/// independently budgeted tile updates, one pass cannot expose mixed gesture
/// generations. The ordinary paint walk still owns all clip, blend, opacity,
/// instance, image, and text semantics.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_viewport(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    plan: &ViewportPaintPlan,
    reveal: Option<&super::SceneRevealPlan>,
) {
    // Compile a reveal’s retained commands after its viewport plan recurs.
    let retained = reveal.is_none() || plan.painted_reveal.replace(true);
    paint_viewport_impl(
        canvas,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        plan,
        reveal,
        retained,
    );
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_viewport_oracle(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    plan: &ViewportPaintPlan,
    reveal: Option<&super::SceneRevealPlan>,
) {
    paint_viewport_impl(
        canvas,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        plan,
        reveal,
        false,
    );
}

#[allow(clippy::too_many_arguments)]
fn paint_viewport_impl(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    plan: &ViewportPaintPlan,
    scene_reveals: Option<&super::SceneRevealPlan>,
    retained: bool,
) {
    let factor = viewport.factor();
    if factor <= 0.0 {
        return;
    }
    let world = Rect::from_xywh(
        -viewport.tx,
        -viewport.ty,
        viewport.surface_w / factor,
        viewport.surface_h / factor,
    )
    .with_outset((plan.sampling_outset, plan.sampling_outset));
    let draw_start = crate::metrics::now();
    let pass = PaintPass {
        scene_reveals,
        pool,
        modifiers,
        tile_world: world,
        factor,
        isolate_wide_blurs: false,
        blur_sigma_cap: if plan.sampling_outset > 0. {
            plan.sampling_outset / 3.
        } else {
            f32::INFINITY
        },
        show_shadows: lod.show_shadows,
        screen_scale: viewport.scale,
        paint_slice_guides: true,
        paint_component_set_outlines: true,
        component_set_outline_trace: None,
        guide_backdrop: None,
        backdrop_capture: None,
        images,
        instances,
        relevant: Some(&plan.tree),
        text_layout,
        programs,
        path_simplify_area: path_simplify_threshold(lod, factor),
        fast_mode,
        overrides: None,
        program_content_root: None,
    };

    canvas.save();
    canvas.translate((viewport.tx * factor, viewport.ty * factor));
    canvas.scale((factor, factor));
    let outlines = backdrop_outlines(pool, &pass);
    if outlines.is_empty()
        && retained
        && plan.retained.borrow_mut().paint(canvas, &pass, &plan.tree)
    {
        canvas.restore();
        crate::metrics::with_metrics(|m| m.direct_draw_us = crate::metrics::elapsed_us(draw_start));
        return;
    }
    let prefix = |canvas: &Canvas, capture: &super::guide_backdrop::BackdropCapture| {
        paint_viewport_roots(
            canvas,
            &PaintPass {
                paint_component_set_outlines: false,
                backdrop_capture: Some(capture),
                ..pass
            },
        );
    };
    let backdrop = super::guide_backdrop::GuideBackdrop {
        prefix: &prefix,
        outlines: &outlines,
        pool,
    };
    paint_viewport_roots(
        canvas,
        &PaintPass {
            guide_backdrop: (!outlines.is_empty()).then_some(&backdrop),
            ..pass
        },
    );
    canvas.restore();
    crate::metrics::with_metrics(|m| m.direct_draw_us = crate::metrics::elapsed_us(draw_start));
}

fn paint_viewport_roots(canvas: &Canvas, pass: &PaintPass<'_>) {
    let identity = Matrix::new_identity();
    let roots = pass
        .relevant
        .expect("viewport has a paint tree")
        .children_of(ROOT_PARENT);
    let mut active = ActivePath::default();
    let mut paint = |root| {
        if pass.pool.get(root).is_some_and(|shape| {
            is_subpixel_leaf(
                shape,
                pass.pool,
                pass.factor,
                pass.modifiers,
                pass.text_layout,
            )
        }) {
            return false;
        }
        let _ = paint_subtree(canvas, pass, root, &identity, 1.0, 0, &mut active);
        debug_assert!(active.is_empty());
        true
    };
    let stopped = || pass.backdrop_capture.is_some_and(|capture| capture.done());
    #[cfg(not(feature = "blood"))]
    for &root in roots {
        if stopped() {
            break;
        }
        paint(root);
    }
    #[cfg(feature = "blood")]
    blood::regular_units(0..roots.len(), None, stopped, |index| {
        if paint(roots[index]) {
            blood::UnitResult::Drawn
        } else {
            blood::UnitResult::Culled
        }
    });
}

/// Render ONE variant subtree into `canvas` for an instance snapshot (C.7,
/// §14.5). CTX-AGNOSTIC: the caller provides the canvas (a GPU offscreen surface
/// in `wasm_api`, a raster surface in tests), so this never touches the GPU
/// context; the snapshot cache + surface allocation live in `wasm_api`.
///
/// The variant's body starts at its effect-padding offset in the surface.
/// Source root X/Y/rotation are canvas placement and cancel; bake padding and
/// `factor` remain, along with source skew/reflection and dimensions. Its
/// descendants ride along. The walk reuses the SAME `paint_subtree` as a tile
/// paint, so nested fills/strokes/effects/clips/images all render correctly.
///
/// NESTED INSTANCES: an instance INSIDE the variant subtree gets an
/// `EmptyInstanceProvider` here, so it has no snapshot of its own to blit and
/// the walk paints its variant subtree inline instead; correct content, one
/// bake deep rather than a cache per level. Nested IMAGES render normally via
/// the passed `images`.
/// NO LOD / pan: a snapshot is the variant's full content at bake scale.
#[allow(clippy::too_many_arguments)]
pub fn snapshot_variant(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    variant_id: u32,
    variant_x: f32,
    variant_y: f32,
    factor: f32,
    // B.1a: the per-instance override lens for THIS bake. `Some(ctx)` bakes the
    // variant subtree with the group's component-property overrides applied (a
    // hidden child is skipped in the snapshot); `None` bakes the variant as-is
    // (the zero-override / shared-per-variant snapshot, today's behavior).
    overrides: Option<&super::OverrideContext>,
    text_layout: &dyn crate::render::text::TextLayoutProvider,
    programs: &dyn ProgramProvider,
) {
    canvas.clear(Color::TRANSPARENT);
    let pass = PaintPass {
        scene_reveals: None,
        pool,
        modifiers,
        // A snapshot has no tile cell: the variant's whole content is wanted,
        // so the cull rect spans everything.
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        // A snapshot bakes the variant at full detail; the bake `factor` keeps
        // every variant element above 1 px, so the sub-pixel skip is inert here
        // (and stays scale-correct rather than disabled).
        factor,
        // A snapshot bakes the WHOLE padded subtree in one surface: no tile
        // boundary to seam at, so the blur σ is never capped here.
        isolate_wide_blurs: false,
        blur_sigma_cap: f32::INFINITY,
        // A snapshot bakes the variant's full detail (no LOD skip): it's a
        // fixed-resolution intermediate, not a zoom-dependent tile. The per-shape
        // gradient flatten in the walk is inert here: the snapshot `factor` keeps
        // every variant element well above the near-dot threshold.
        show_shadows: true,
        screen_scale: 1.0,
        paint_slice_guides: true,
        paint_component_set_outlines: false,
        component_set_outline_trace: None,
        guide_backdrop: None,
        backdrop_capture: None,
        images,
        instances: &crate::render::instances::EmptyInstanceProvider,
        // A snapshot wants the WHOLE variant subtree (no tile prune).
        relevant: None,
        // The SAME layouts a tile paint uses. A bake that cannot see them draws a
        // component's card without its caption, and the promotion threshold then
        // decides whether a label exists, which is not a decision a cache is
        // allowed to make. The caller lays text out first and passes it here.
        text_layout,
        programs,
        // A snapshot bakes the variant's full path detail (no geometry LOD):
        // 0.0 is the identity threshold (8c.3).
        path_simplify_area: 0.0,
        // A snapshot IS the crisp result a settled tile blits, always full fidelity
        // (shadows / blur / AA on), never the fast-mode path.
        fast_mode: false,
        // B.1a: the group's per-instance override lens, applied to the whole
        // variant subtree so the baked snapshot honors this group's hidden children.
        overrides,
        program_content_root: None,
    };
    let Some(variant) = pool.get(variant_id) else {
        return;
    };
    let effective = modifiers.effective_local(variant);
    // variant_x/y are the padded bake left/top, not the source root position.
    // Preserve that padding and scale while removing the effective source pose.
    let base = Matrix::scale((factor, factor))
        * Matrix::translate((variant.x - variant_x, variant.y - variant_y))
        * crate::render::transform::instance_source_pose_base_matrix(&effective);
    canvas.save();
    canvas.concat(&base);
    let mut active = ActivePath::default();
    let _ = paint_subtree(canvas, &pass, variant_id, &base, 1.0, 0, &mut active);
    canvas.restore();
}

/// Bake node `id`'s subtree into `canvas` as the input of its program effects:
/// the canvas occurrence, for the frame's program-effect pre-pass. `canvas`
/// covers the node's box at `density` pixels per node-local unit. Full detail,
/// like a snapshot: no LOD, no fast mode, no tile prune. Nested instances blit
/// the frame's resolved snapshots through `instances`. Returns whether the
/// image includes a Component Set wrapper that an instance must not reuse.
#[allow(clippy::too_many_arguments)]
pub fn bake_program_effect_content(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    id: u32,
    world: &Matrix,
    extent: Rect,
    density: f32,
) -> bool {
    let Some(shape) = pool.get(id) else {
        canvas.clear(Color::TRANSPARENT);
        return false;
    };
    let eff = modifiers.effective_local(shape);
    let pass = PaintPass {
        scene_reveals: None,
        pool,
        modifiers,
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        factor: density,
        isolate_wide_blurs: false,
        blur_sigma_cap: f32::INFINITY,
        show_shadows: true,
        screen_scale: 1.0,
        paint_slice_guides: true,
        paint_component_set_outlines: true,
        component_set_outline_trace: None,
        guide_backdrop: None,
        backdrop_capture: None,
        images,
        instances,
        relevant: None,
        text_layout,
        programs,
        path_simplify_area: 0.0,
        fast_mode: false,
        overrides: None,
        program_content_root: Some(id),
    };
    let mut active = ActivePath::default();
    super::program_effect::paint_effect_content(
        canvas,
        &pass,
        id,
        &crate::render::transform::local_matrix(&eff),
        world,
        extent,
        density,
        0,
        &mut active,
    )
    .unwrap_or_default()
}

/// Render node `id`'s subtree into `canvas` for an OFFSCREEN EXPORT (X2: PNG/JPG
/// bake). CTX-AGNOSTIC exactly like `snapshot_variant`: the caller owns the surface
/// (a GPU offscreen target in `wasm_api`, a raster surface in tests), so this never
/// touches the GPU context. It reuses the SAME `paint_subtree` walk, the one hot
/// paint core, so every fill/stroke/effect/clip/image renders identically to the
/// on-screen canvas.
///
/// Differs from `snapshot_variant` in exactly what an export needs over a snapshot:
///   * the caller supplies the full world→surface `base` matrix (`S(scale) ·
///     T(-origin) · parent_world`; see `engine::export`), so the node lands at its
///     WORLD placement clipped to `origin`-relative export pixels, ancestor
///     transforms included;
///   * the LIVE `instances` + `text_layout` providers are passed IN (a snapshot
///     defers both), so an exported subtree's component instances and text paint
///     rather than dropping out;
///   * `clear` is caller-chosen: TRANSPARENT for PNG, WHITE for JPEG (JPEG has no
///     alpha; flattening onto white matches the mainstream tools' JPG convention).
///
/// `factor` is the export device factor (= `scale`): it drives the pass's per-shape
/// sub-pixel / gradient-perceptibility decisions so they stay scale-correct at the
/// chosen export resolution. Full fidelity throughout: no LOD, no fast-mode, no
/// tile prune (the whole subtree is wanted).
#[allow(clippy::too_many_arguments)]
pub fn paint_export_subtree(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    id: u32,
    base: &Matrix,
    factor: f32,
    clear: Color,
) {
    let _ = try_paint_export_subtree(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        id,
        base,
        factor,
        clear,
    );
}

#[allow(clippy::too_many_arguments)]
pub fn try_paint_export_subtree(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    id: u32,
    base: &Matrix,
    factor: f32,
    clear: Color,
) -> Result<(), PaintWalkError> {
    try_paint_export_roots(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        &[id],
        base,
        factor,
        clear,
    )
}

/// Paint ordered export roots with one clear and one shared full-fidelity pass.
#[allow(clippy::too_many_arguments)]
pub fn paint_export_roots(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
    clear: Color,
) {
    let _ = try_paint_export_roots(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        roots,
        base,
        factor,
        clear,
    );
}

#[allow(clippy::too_many_arguments)]
pub fn try_paint_export_roots(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
    clear: Color,
) -> Result<(), PaintWalkError> {
    canvas.clear(clear);
    try_paint_export_root_slice(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        roots,
        base,
        factor,
    )
}

/// Paint a SLICE of export roots onto an ALREADY-CLEARED canvas. Split out of
/// `paint_export_roots` so a resumable export can paint a few roots per frame
/// without re-clearing what it already painted; the caller owns the one clear.
///
/// `save`/`concat`/`restore` bracket each slice, which is EXACTLY equivalent to
/// one bracket around the whole list: `restore` returns the canvas to the state
/// `save` captured, so slice N+1 starts from the same CTM slice N did. That
/// equivalence is what lets the export split the walk and still be byte-identical
/// to a single-pass bake.
///
/// Inherits `paint_export_roots`'s `too_many_arguments` allow rather than growing
/// a params struct: this is one half of a split pair, and giving one half a struct
/// would make the two read as different kinds of function for no gain.
#[allow(clippy::too_many_arguments)]
pub fn paint_export_root_slice(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
) {
    let _ = try_paint_export_root_slice(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        roots,
        base,
        factor,
    );
}

#[allow(clippy::too_many_arguments)]
pub fn try_paint_export_root_slice(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
) -> Result<(), PaintWalkError> {
    try_paint_root_slice_scope(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        roots,
        base,
        factor,
        super::walk::RootPaintScope::Complete,
    )
    .map(|_| ())
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn try_paint_layer_blur_source(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    root: u32,
    base: &Matrix,
    factor: f32,
) -> Result<Option<skia_safe::Paint>, PaintWalkError> {
    try_paint_root_slice_scope(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        text_layout,
        programs,
        &[root],
        base,
        factor,
        super::walk::RootPaintScope::LayerBlurSource,
    )
}

#[allow(clippy::too_many_arguments)]
fn try_paint_root_slice_scope(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
    scope: super::walk::RootPaintScope,
) -> Result<Option<skia_safe::Paint>, PaintWalkError> {
    let pass = PaintPass {
        scene_reveals: None,
        pool,
        modifiers,
        // The whole subtree is wanted: no tile cell to cull against.
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        factor,
        // One surface, no tile boundary to seam a blur at, never cap σ.
        isolate_wide_blurs: false,
        blur_sigma_cap: f32::INFINITY,
        // An export is a crisp, full-fidelity result: shadows on, no LOD skips.
        show_shadows: true,
        screen_scale: factor,
        paint_slice_guides: false,
        paint_component_set_outlines: false,
        component_set_outline_trace: None,
        guide_backdrop: None,
        backdrop_capture: None,
        images,
        // Whatever the caller supplies. Both export callers pass an EMPTY map,
        // so every instance takes the walk's inline fallback and paints its
        // variant subtree live, through its own override lens: correct, and the
        // only route that works for a variant reading the backdrop, which is
        // never snapshot-baked. Threading a real map through here would need the
        // same fidelity gate the tile pre-pass applies.
        instances,
        // Whole subtree: no tile prune.
        relevant: None,
        // LIVE laid-out text (unlike a variant snapshot, which defers text): an
        // exported subtree's text paints from the warm layout cache.
        text_layout,
        programs,
        // Full path detail: 0.0 is the identity threshold (no geometry LOD).
        path_simplify_area: 0.0,
        // Always full fidelity: an export is the crisp result, never the fast path.
        fast_mode: false,
        // No instance-override lens at the export root (the walk enters one itself
        // inside any nested instance's subtree).
        overrides: None,
        program_content_root: None,
    };
    // Pre-concat the world→surface CTM onto the canvas; the `paint_subtree`
    // contract (see walk.rs: "The canvas already carries the tile transform …
    // concat'd by the recursion"): the walk ONLY concats each node's LOCAL matrix,
    // so the device transform MUST already be on the canvas. `paint_tile` does the
    // same (translate + scale before the walk). Without it a node NOT at world
    // origin painted at its raw world coords: OFF the `dw × dh` surface → a blank
    // export. `base` = S(scale) · T(-origin) · parent_world, so the export root
    // lands at `(0, 0, w·scale, h·scale)` and its descendants ride along.
    canvas.save();
    canvas.concat(base);
    // parent_matrix stays `base` (no separate world `parent_world` needed): the
    // walk's `world_matrix` is consumed ONLY for tile culling, which an export
    // disables via the infinite `tile_world` above, and as the child/instance
    // parent_matrix, threaded self-consistently with the canvas (never to place a
    // draw). Its absolute value is therefore inert for an export; only the canvas
    // CTM positions the paint.
    let mut active = ActivePath::default();
    let mut result = Ok(None);
    let mut paint = |id| {
        result =
            super::walk::paint_subtree_scope(canvas, &pass, id, base, 1.0, 0, &mut active, scope);
        result.is_ok()
    };
    #[cfg(not(feature = "blood"))]
    for &id in roots {
        if !paint(id) {
            break;
        }
    }
    #[cfg(feature = "blood")]
    blood::regular_units(
        0..roots.len(),
        None,
        || false,
        |index| {
            if paint(roots[index]) {
                blood::UnitResult::Drawn
            } else {
                blood::UnitResult::Stop
            }
        },
    );
    canvas.restore();
    result
}

/// One authored-order stream serves all native inputs. Batches can only join
/// adjacent compatible Gaussian sources; ordinary/backdrop work stays ordered.
#[allow(clippy::too_many_arguments)]
#[cfg(not(feature = "blood"))]
fn paint_filtered_units(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    plan: Option<&RegionPaintPlan>,
    range: Range<usize>,
    max_layers: u32,
    ctx: &mut skia_safe::gpu::DirectContext,
    executor: &mut dyn crate::render::effects::executor::EffectExecutor,
) -> usize {
    use super::filtered::{Preparation, UnitScope};
    use crate::render::effects::executor::Admission;
    let identity = Matrix::new_identity();
    let mut ancestors = crate::scratch::ID_VECS.acquire();
    let mut active = ActivePath::default();
    let mut next = range.start;
    let cost_start = super::save_layer_count();
    // Memory admission bounds GPU storage, not the CPU cost of recording an
    // atlas. Yield only at an authored-unit boundary, then submit its complete
    // prepared prefix. A root remains atomic; no partially painted subtree is
    // ever exposed. The outer renderer retains its overall frame deadline.
    let started = crate::metrics::now();
    let slice_time = std::time::Duration::from_millis(2);
    while next < range.end {
        if next > range.start && started.elapsed() >= slice_time {
            return next;
        }
        let mut sources = Vec::new();
        let first = next;
        let mut batch_start = next;
        let mut cursor = next;
        while cursor < range.end {
            if cursor > first && started.elapsed() >= slice_time {
                break;
            }
            let (id, root_scope, native_filters) =
                region_unit_at(plan, pass.pool, cursor, &mut ancestors);
            if pass.pool.get(id).is_some_and(|s| {
                is_subpixel_leaf(s, pass.pool, pass.factor, pass.modifiers, pass.text_layout)
            }) {
                if !sources.is_empty() {
                    break;
                }
                next = cursor + 1;
                cursor += 1;
                continue;
            }
            let Some(scope) = UnitScope::new(pass, &ancestors, &identity) else {
                if !sources.is_empty() {
                    break;
                }
                next = cursor + 1;
                cursor += 1;
                continue;
            };
            // A clean backdrop replays these same units through Skia. Keep
            // the timed continuation even when the region uses that route.
            let preparation = if native_filters && pass.guide_backdrop.is_none() {
                super::filtered::prepare(
                    canvas,
                    pass,
                    scope,
                    id,
                    ctx,
                    executor,
                    sources
                        .first()
                        .map(|s: &super::filtered::PreparedSource| &s.plan),
                )
            } else {
                Ok(Preparation::Ordinary(scope))
            };
            match preparation {
                Ok(Preparation::Filtered(source)) => {
                    if sources.is_empty() {
                        batch_start = cursor;
                    }
                    sources.push(source);
                    cursor += 1;
                    let maximum =
                        match executor.admit(ctx, &sources[0].plan, range.end - batch_start) {
                            Admission::Ready(page) => page.count,
                            _ => 1,
                        };
                    if sources.len() >= maximum
                        || super::save_layer_count().saturating_sub(cost_start) >= max_layers
                    {
                        break;
                    }
                }
                Ok(Preparation::Ordinary(scope)) => {
                    if !sources.is_empty() {
                        break;
                    }
                    let _ = scope.paint(canvas, pass, id, &mut active, root_scope);
                    next = cursor + 1;
                    cursor += 1;
                    if super::save_layer_count().saturating_sub(cost_start) >= max_layers {
                        return next;
                    }
                }
                Ok(Preparation::Pending | Preparation::Different) => break,
                Err(_) => {
                    if !sources.is_empty() {
                        break;
                    }
                    next = cursor + 1;
                    cursor += 1;
                }
            }
        }
        if !sources.is_empty() {
            let mut used = 0;
            while used < sources.len() {
                let page = match executor.admit(ctx, &sources[used].plan, sources.len() - used) {
                    Admission::Ready(page) => page,
                    _ => return batch_start + used,
                };
                if !super::filtered::execute(
                    canvas,
                    ctx,
                    executor,
                    page,
                    &sources[used..used + page.count],
                ) {
                    return batch_start + used;
                }
                used += page.count;
                next = batch_start + used;
            }
            if super::save_layer_count().saturating_sub(cost_start) >= max_layers {
                return next;
            }
        } else if next == first {
            break;
        }
    }
    next
}

#[cfg(feature = "blood")]
use blood::filtered_units as paint_filtered_units;

#[cfg(test)]
impl ViewportPaintPlan {
    pub(crate) fn retained_limit_for_test(&self, limit: usize) {
        *self.retained.borrow_mut() = super::retained::RetainedProgramCache::with_byte_limit(limit);
    }
    pub(crate) fn retained_bytes_for_test(&self) -> usize {
        self.retained.borrow().bytes()
    }
    pub(crate) fn retained_builds_for_test(&self) -> usize {
        self.retained.borrow().builds()
    }
    pub(crate) fn retained_body_recompiles_for_test(&self) -> usize {
        self.retained.borrow().body_recompiles()
    }
}
