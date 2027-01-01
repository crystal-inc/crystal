//! Region selection and effective resource dependencies shared by live consumers.
//! Payload caches stay with their existing owners. A region plan retains only
//! geometry and resource identities and is rebuilt on scene/overlay/range changes.
use std::collections::{HashMap, HashSet};

use super::resource_occurrence::{ResourceOccurrenceCursor, ResourceOccurrenceStep};
use super::resource_text::{EffectiveTextNeeds, TextFailure};
use super::resource_walk::{EffectiveOccurrenceResourceStep, EffectiveOccurrenceResourceWalk};
use super::snapshot_variants::node_overlaps_range;
use super::tile_space::visible_interest_rects;
use super::RenderState;
use crate::render::paint::EffectiveOccurrenceResources;
use crate::render::Clock;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::ImageFit;
use crate::scene::shape::{Kind, NodeChange};
use crate::scene::shapes_pool::{ShapeSource, ShapesPool};
use crate::tiles::grid::{
    tile_baked_world_rect, world_to_tiles, Bounds, TileGrid, TileRange, CANONICAL_INDEX_FACTOR,
};

/// How far past the interest range the cached spatial query reaches per side:
/// this fraction of the range, never less than one tile. A pan crosses tile
/// boundaries for a while before it leaves that region.
const QUERY_SLACK: f32 = 0.25;

/// A region query kept across tile-range changes. The query itself (candidates,
/// their ancestor closure and the bleed walk over them) costs per node in the
/// region, which is most of the page when zoomed out; filtering what it found
/// down to the current range costs one index lookup per candidate.
struct SpatialQuery {
    scene: u64,
    grid: u64,
    modifier_mode: u8,
    modifiers: u64,
    factor: f32,
    /// The world region queried and the candidates it held.
    world: Bounds,
    candidates: HashSet<u32>,
    /// World units the bleed padded the query by.
    bleed: f32,
}

impl SpatialQuery {
    fn covers_region(
        &self,
        scene: u64,
        grid: u64,
        mode: u8,
        modifiers: u64,
        factor: f32,
        world: Bounds,
    ) -> bool {
        self.scene == scene
            && self.grid == grid
            && self.modifier_mode == mode
            && self.modifiers == modifiers
            && self.factor == factor
            && covers(self.world, world)
    }
}

/// A conservative broad phase shared with program prepasses. The exact projected
/// bounds are still checked by the consumer. A direct drag can move a subtree
/// beyond its indexed cells, and a layout between passes can change membership.
pub(super) fn indexed_candidates(
    state: &RenderState,
    range: TileRange,
    factor: f32,
) -> Option<&HashSet<u32>> {
    if state.direct_modifier_paint {
        return None;
    }
    let query = state.resource_needs.query.as_ref()?;
    let (mode, modifiers) = if state.compositor_translation.is_some() {
        (1, 0)
    } else {
        (0, state.modifiers.revision())
    };
    query
        .covers_region(
            state.pool.scene_revision(),
            state.grid.membership_revision(),
            mode,
            modifiers,
            factor,
            range_world(range, factor),
        )
        .then_some(&query.candidates)
}

#[cfg(test)]
thread_local! {
    static SPATIAL_QUERIES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Region queries run on this thread (tests only).
#[cfg(test)]
pub(super) fn test_spatial_queries() -> usize {
    SPATIAL_QUERIES.with(|count| count.get())
}

fn grown(world: Bounds, dx: f32, dy: f32) -> Bounds {
    Bounds {
        x: world.x - dx,
        y: world.y - dy,
        w: world.w + 2.0 * dx,
        h: world.h + 2.0 * dy,
    }
}

fn covers(outer: Bounds, inner: Bounds) -> bool {
    inner.x >= outer.x
        && inner.y >= outer.y
        && inner.x + inner.w <= outer.x + outer.w
        && inner.y + inner.h <= outer.y + outer.h
}

/// The candidates `query_paint_region(world)` would return, taken from a cached
/// query over a region containing `world`: the ids the grid indexes inside
/// `world` grown by the cached bleed, by the same cell test `ids_in_world` uses.
/// The cached bleed was measured over the larger region, so it is never smaller.
fn candidates_within(grid: &TileGrid, query: &SpatialQuery, world: Bounds) -> HashSet<u32> {
    let range = within_range(query, world);
    query
        .candidates
        .iter()
        .copied()
        .filter(|&id| within(grid, range, id))
        .collect()
}

/// The canonical cells `candidates_within(world)` keeps the query's ids by.
fn within_range(query: &SpatialQuery, world: Bounds) -> TileRange {
    world_to_tiles(
        &grown(world, query.bleed, query.bleed),
        CANONICAL_INDEX_FACTOR,
        1.0,
    )
}

fn within(grid: &TileGrid, range: TileRange, id: u32) -> bool {
    grid.tiles_of(id)
        .is_some_and(|tiles| ranges_overlap(tiles, range))
}

fn ranges_overlap(a: TileRange, b: TileRange) -> bool {
    !a.is_empty()
        && !b.is_empty()
        && a.min_col <= b.max_col
        && a.max_col >= b.min_col
        && a.min_row <= b.max_row
        && a.max_row >= b.min_row
}

/// The most ids one catch-up re-tests; past it a fresh query is cheaper.
const SCENE_EDIT_LIMIT: usize = 16_384;

/// Re-tests a catch-up may spend beyond the size of the query it updates.
const CATCH_UP_SLACK: usize = 256;

/// Nodes the scene edits since revision `from` may have moved in or out of a
/// spatial query: the ids written or removed, and the subtrees of those whose
/// placement, visibility, hierarchy or effects changed (what reaches a
/// descendant's world box, visibility or inherited filter support).
struct SceneEdits {
    from: u64,
    to: u64,
    ids: HashSet<u32>,
}

impl SceneEdits {
    /// Add `id`; `false` once the journal would exceed what a catch-up re-tests.
    fn note(&mut self, id: u32) -> bool {
        self.ids.insert(id);
        self.ids.len() <= SCENE_EDIT_LIMIT
    }
}

fn reaches_subtree(change: NodeChange) -> bool {
    [
        NodeChange::PLACEMENT,
        NodeChange::VISIBILITY,
        NodeChange::HIERARCHY,
        NodeChange::SCOPE,
        NodeChange::RESTRUCTURE,
    ]
    .into_iter()
    .any(|flag| change.intersects(flag))
}

#[path = "resource_priority.rs"]
mod priority;

#[derive(PartialEq)]
struct Key {
    scene: u64,
    grid: u64,
    modifiers: u64,
    modifier_mode: u8,
    visible: TileRange,
    interest: TileRange,
    factor: f32,
}

pub(super) struct ImageNeed {
    /// The indexed root whose discovery found it.
    pub root: u32,
    pub asset: u32,
    pub fit: ImageFit,
    pub width: f32,
    pub height: f32,
    pub visible: bool,
}

struct PendingNode {
    root: u32,
    resources: EffectiveOccurrenceResources,
    width: f32,
    height: f32,
    visible: bool,
    images: crate::render::paint::ImageResourceCursor,
    images_complete: bool,
    text: Option<ResourceOccurrenceCursor>,
    text_identity_checked: bool,
}

/// Structural text membership derived lazily from one resource plan. Paragraph
/// validity and payload retention remain with the text prepass.
pub(super) struct TextCandidates {
    pub visible: HashSet<u32>,
    pub ordered: Vec<u32>,
}

#[derive(Default)]
pub(super) struct ResourceNeeds {
    key: Option<Key>,
    /// The spatial query `candidates` was last filtered from.
    query: Option<SpatialQuery>,
    /// Scene edits since the query's scene revision, for catching it up.
    edits: Option<SceneEdits>,
    /// Spatially admitted resource consumers (text, images, instances), including
    /// neighbors needed by effects. Geometry-only nodes still paint normally.
    pub candidates: HashSet<u32>,
    pub(super) text: EffectiveTextNeeds,
    pub text_candidates: Option<std::sync::Arc<TextCandidates>>,
    roots: Vec<u32>,
    visible_roots: HashSet<u32>,
    /// The roots the current walk visits: `roots` not already discovered.
    walk_roots: Vec<u32>,
    /// Roots whose discovery finished under the current raster inputs. A camera
    /// move keeps what they found instead of walking them again.
    discovered: HashSet<u32>,
    /// The root the walk is inside, finished once the walk leaves it.
    walking_root: Option<u32>,
    /// Variants found per root, so a kept root keeps its variants.
    root_variants: HashMap<u32, HashSet<u32>>,
    walk: Option<EffectiveOccurrenceResourceWalk>,
    pending: Option<PendingNode>,
    pub images: Vec<ImageNeed>,
    pub variants: HashSet<u32>,
    pub uploads_pending: bool,
    /// Scene assets this frame did not bring to their target texture: a
    /// first decode, a resample still being prepared, or an upload the frame
    /// had no room for. Their users' tiles wait for them (`image_hold`).
    pub awaiting_uploads: HashSet<u32>,
    pub animation_uploads_pending: bool,
    pub animation_images: HashMap<u32, (u32, u32)>,
    /// Last observed dependencies per indexed root, including roots that have
    /// since left the viewport. Their cached tiles/snapshots still need invalidation.
    pub users: HashMap<u32, HashSet<u32>>,
    /// Positive image observations under the current source revision. Retain
    /// offscreen observations across selection/geometry replans; only current
    /// selected roots contribute warmth. Historical consumers live in users.
    observed_images: HashMap<u32, HashSet<u32>>,
    pub complete: bool,
    pub failed: bool,
}

impl ResourceNeeds {
    /// Only image and instance roots depend on zoom-specific textures. Reuse
    /// the discovery pass's conservative bleed, including neighbouring inputs
    /// to spatial filters. An incomplete or expensive proof is a cache miss.
    #[cfg(desktop_zoom_preview)]
    pub(super) fn independent_of_raster_resources(
        &self,
        grid: &TileGrid,
        tile: crate::tiles::grid::Tile,
        factor: f32,
        root_limit: usize,
    ) -> bool {
        let Some(key) = &self.key else {
            return false;
        };
        if !self.complete
            || self.failed
            || key.grid != grid.membership_revision()
            || key.factor != factor
            || !key.interest.contains(tile)
            || self.roots.len() > root_limit
        {
            return false;
        }
        // A completed plan with no image or occurrence roots is independent
        // everywhere in its interest range, even without a spatial query.
        if self.roots.is_empty() {
            return true;
        }
        let Some(query) = &self.query else {
            return false;
        };
        let range = within_range(query, tile_baked_world_rect(tile, factor));
        !self.roots.iter().any(|&id| within(grid, range, id))
    }

    /// Record a scene edit that took the pool from revision `from` to its
    /// current one. Consecutive edits accumulate. Nothing is recorded when no
    /// catch-up could use it (no query at `from`, a query with a bleed
    /// margin, or a `direct` translation drag) and a journal that outgrows
    /// `SCENE_EDIT_LIMIT` is dropped: the next plan then queries afresh.
    pub(super) fn note_scene_edit(
        &mut self,
        pool: &ShapesPool,
        from: u64,
        applied: &crate::scene::apply_delta_v2::AppliedDelta,
        direct: bool,
    ) {
        let to = pool.scene_revision();
        if to == from {
            return;
        }
        let usable = !direct && self.query.as_ref().is_some_and(|query| query.bleed == 0.0);
        let mut edits = match self.edits.take() {
            Some(edits) if usable && edits.to == from => edits,
            _ if usable && self.query.as_ref().is_some_and(|query| query.scene == from) => {
                SceneEdits {
                    from,
                    to,
                    ids: HashSet::new(),
                }
            }
            _ => return,
        };
        edits.to = to;
        for &id in applied.upserted.iter().chain(&applied.removed) {
            if !edits.note(id) {
                return;
            }
        }
        // A node can be both a changed root and a descendant of another root.
        // Visit its children once per delta, even when it is already journaled.
        let mut expand: Vec<u32> = applied
            .changes
            .iter()
            .filter(|(_, change)| reaches_subtree(**change))
            .map(|(&id, _)| id)
            .collect();
        let mut expanded = HashSet::new();
        while let Some(parent) = expand.pop() {
            if !expanded.insert(parent) {
                continue;
            }
            for &child in pool.children_of(parent) {
                if !edits.note(child) {
                    return;
                }
                expand.push(child);
            }
        }
        self.edits = Some(edits);
    }

    /// Bring the cached spatial query to the current scene and grid by
    /// re-testing only the nodes edits and grid membership changes touched,
    /// returning them. `None` when that cannot give exactly what a fresh query
    /// would: the query's raster inputs differ, an edit is unaccounted for, or
    /// the bleed margin (which decides the region every node is tested
    /// against) may have changed.
    fn catch_up_query(
        &mut self,
        grid: &TileGrid,
        pool: &ShapesPool,
        modifiers: &Modifiers,
        key: &Key,
    ) -> Option<HashSet<u32>> {
        let edits = self.edits.take();
        let query = self.query.as_mut()?;
        // A zero bleed cannot shrink, so only growth needs checking below.
        if query.modifier_mode != key.modifier_mode
            || query.modifiers != key.modifiers
            || query.factor != key.factor
            || query.bleed != 0.0
        {
            return None;
        }
        let mut changed = HashSet::new();
        if query.scene != key.scene {
            let edits = edits.filter(|e| e.from == query.scene && e.to == key.scene)?;
            changed = edits.ids;
        }
        let moved = grid.membership_changes_since(query.grid)?;
        // Never spend more than the fresh query would: it visits about the
        // ids its region holds, a catch-up about the ids it re-tests.
        let budget = query.candidates.len() + CATCH_UP_SLACK;
        if changed.len() + moved.len() > budget {
            return None;
        }
        changed.extend(moved.iter().copied());
        let region = TileGrid::index_range(&query.world);
        let held = |id: u32| query.candidates.contains(&id) || within(grid, region, id);
        // A variant root's own reach is read through every instance drawing
        // it (`tile_bleed_bucket`; nothing below the root is), wherever the
        // variant sits: one carrying a margin gives up before the region
        // filter below would drop it, unless no instance of it is here.
        if changed.iter().any(|&id| {
            pool.is_variant_key(id)
                && (held(id)
                    || (pool
                        .get(id)
                        .is_some_and(|v| crate::render::effects::filter_sample_reach(v) > 0.0)
                        && pool.instances_of(id).into_iter().any(&held)))
        }) {
            return None;
        }
        // Only an id indexed in the region, or one the query held, can change
        // what it holds; the rest of an edit stream is elsewhere.
        changed.retain(|&id| held(id));
        // Every term of the bleed a changed node can affect (its own margin,
        // its world, inherited support, an ancestor gaining a child) is
        // evaluated over the changed nodes and their ancestors. The others
        // were below one pixel when the query measured them. A changed node
        // that claims a margin itself gives up before the closure is built.
        if pool.effect_node_count() > 0 {
            let live: Vec<u32> = changed
                .iter()
                .copied()
                .filter(|&id| pool.get(id).is_some())
                .collect();
            if live.iter().any(|&id| {
                pool.get(id).is_some_and(|shape| {
                    shape.effects.iter().any(|effect| {
                        effect.visible && crate::render::effects::claims_bleed_margin(effect)
                    })
                })
            }) {
                return None;
            }
            let relevant = crate::render::paint::relevant_from_ids(live.into_iter(), pool);
            if super::compose::tile_bleed_bucket(pool, &relevant, key.factor, modifiers) != 0 {
                return None;
            }
        }
        // With no bleed the query holds exactly the ids indexed in its region.
        for &id in &changed {
            if within(grid, region, id) {
                query.candidates.insert(id);
            } else {
                query.candidates.remove(&id);
            }
        }
        query.scene = key.scene;
        query.grid = key.grid;
        Some(changed)
    }

    /// Begin discovery over `roots`, walking only those not yet discovered.
    fn start_walk(&mut self, roots: Vec<u32>, visible_roots: HashSet<u32>) {
        self.walk_roots = roots
            .iter()
            .copied()
            .filter(|root| !self.discovered.contains(root))
            .collect();
        self.roots = roots;
        self.visible_roots = visible_roots;
        self.walking_root = None;
        self.pending = None;
        self.walk = Some(EffectiveOccurrenceResourceWalk::for_indexed_roots());
        self.complete = false;
        self.failed = false;
    }

    /// The walk reached a node of `root`; the root it was inside is finished.
    fn enter_root(&mut self, root: u32) {
        if self.walking_root != Some(root) {
            if let Some(done) = self.walking_root.replace(root) {
                self.discovered.insert(done);
            }
        }
    }

    /// Whether the relevant roots finished discovery, have their text laid out,
    /// and draw no deferred variants. A snapshot representative (a root outside
    /// `candidates`) is always relevant.
    pub(super) fn ready_to_reveal(
        &self,
        relevant: impl Fn(u32) -> bool,
        deferred_variants: &HashSet<u32>,
        layouts: &super::OverrideTextLayoutCache,
    ) -> bool {
        let relevant = |root: u32| !self.candidates.contains(&root) || relevant(root);
        let finished = self.complete || self.failed;
        self.roots
            .iter()
            .copied()
            .filter(|&root| relevant(root))
            .all(|root| {
                (finished || self.discovered.contains(&root))
                    && self.text.root_settled(root, layouts)
                    && self
                        .root_variants
                        .get(&root)
                        .is_none_or(|variants| variants.is_disjoint(deferred_variants))
            })
    }

    /// Positively observed image identities of current selected roots. Supported
    /// modifiers change geometry, not image identities; source changes reset
    /// these observations before discovery. Historical users are not proof.
    pub(super) fn current_image_assets(&self) -> impl Iterator<Item = u32> + '_ {
        self.roots
            .iter()
            .filter_map(|root| self.observed_images.get(root))
            .flat_map(|assets| assets.iter().copied())
    }
}

pub(super) fn range_world(range: TileRange, factor: f32) -> Bounds {
    let tl = tile_baked_world_rect((range.min_col, range.min_row), factor);
    let br = tile_baked_world_rect((range.max_col, range.max_row), factor);
    Bounds {
        x: tl.x,
        y: tl.y,
        w: br.x + br.w - tl.x,
        h: br.y + br.h - tl.y,
    }
}

pub(super) fn prepare_resource_needs(state: &mut RenderState, clock: &impl Clock, deadline: f64) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::ResourcePrepare,
    );
    let vp = state.bake_viewport();
    let (visible, interest) = visible_interest_rects(&vp);
    let compositor_only = state.compositor_translation.is_some();
    let direct_translation = state.direct_modifier_paint;
    let committed_modifiers = Modifiers::new();
    // A compositor-only translation changes where already-rasterized pixels land,
    // not which images, text, variants, or styles those pixels need. The translated
    // source viewport above still rebuilds this plan when a new tile range enters;
    // the two scalar pointer coordinates must not invalidate the resource graph on
    // every frame.
    let (modifier_mode, raster_modifier_revision) = if compositor_only {
        (1, 0)
    } else if direct_translation {
        (2, state.modifiers.translation_group_membership_revision())
    } else {
        (0, state.modifiers.revision())
    };
    let key = Key {
        grid: state.grid.membership_revision(),
        scene: state.pool.scene_revision(),
        modifiers: raster_modifier_revision,
        modifier_mode,
        visible,
        interest,
        factor: vp.factor(),
    };
    let mut needs = std::mem::take(&mut state.resource_needs);
    if needs.key.as_ref() != Some(&key) {
        needs.text_candidates = None;
        #[cfg(debug_assertions)]
        let _rebuild_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ResourceRebuild,
        );
        if needs.key.as_ref().is_none_or(|old| old.scene != key.scene) {
            needs.users.retain(|id, _| state.pool.get(*id).is_some());
            needs.observed_images.clear();
        }
        let moving = if direct_translation {
            state.translated_subtrees.get(&state.pool, &state.modifiers)
        } else {
            Default::default()
        };
        // Catch the query up over what the edits touched, then the plan's own
        // candidates too when only the scene moved: a region query and a pass
        // over every candidate cost per node in view, every frame an agent
        // streams edits into it.
        // Spatial candidates are consumed by text, occurrences, direct
        // images and the program prepasses. Filters alone need no discovery.
        // Leave the normal empty-plan transition below in charge of retiring
        // pending walks and old resource dependencies after an edit.
        let may_hold_roots =
            state.pool.instance_count() > 0 || state.pool.has_authored_image_users();
        let geometry_only = !may_hold_roots
            && state.pool.text_count() == 0
            && state.program_users.nodes().next().is_none();
        if geometry_only {
            needs.query = None;
            needs.edits = None;
            needs.candidates.clear();
        } else {
            let caught_up = if direct_translation || interest.is_empty() {
                needs.edits = None;
                None
            } else {
                needs.catch_up_query(&state.grid, &state.pool, &state.modifiers, &key)
            };
            let same_window = needs.key.as_ref().is_some_and(|old| {
                old.visible == key.visible
                    && old.interest == key.interest
                    && old.factor == key.factor
                    && old.modifier_mode == key.modifier_mode
                    && old.modifiers == key.modifiers
            });
            let admitted = |pool: &ShapesPool, id: u32| {
                pool.get(id).is_some_and(|shape| {
                    shape.text.is_some()
                        || matches!(shape.kind, Kind::Instance)
                        || shape.instance_variant.is_some()
                        || shape.visible_image_refs().next().is_some()
                }) && super::frame::shown_with_ancestors(pool, id)
            };
            if let Some(changed) = caught_up.filter(|_| same_window) {
                let query = needs.query.as_ref().expect("caught up above");
                let range = within_range(query, range_world(interest, vp.factor()));
                for id in changed {
                    if query.candidates.contains(&id)
                        && within(&state.grid, range, id)
                        && admitted(&state.pool, id)
                    {
                        needs.candidates.insert(id);
                    } else {
                        needs.candidates.remove(&id);
                    }
                }
            } else {
                needs.candidates = if interest.is_empty() {
                    HashSet::new()
                } else {
                    let world = range_world(interest, vp.factor());
                    let current = needs.query.as_ref().is_some_and(|query| {
                        query.covers_region(
                            key.scene,
                            key.grid,
                            key.modifier_mode,
                            key.modifiers,
                            key.factor,
                            world,
                        )
                    });
                    if !current {
                        let tile = tile_baked_world_rect((0, 0), vp.factor());
                        let region = grown(
                            world,
                            (world.w * QUERY_SLACK).max(tile.w),
                            (world.h * QUERY_SLACK).max(tile.h),
                        );
                        #[cfg(test)]
                        SPATIAL_QUERIES.with(|count| count.set(count.get() + 1));
                        let found = super::compose::query_paint_region_including(
                            &state.grid,
                            &state.pool,
                            region,
                            vp.factor(),
                            &state.modifiers,
                            moving.iter().copied(),
                        );
                        needs.query = Some(SpatialQuery {
                            scene: key.scene,
                            grid: key.grid,
                            modifier_mode: key.modifier_mode,
                            modifiers: key.modifiers,
                            factor: key.factor,
                            world: region,
                            bleed: found.bucket() as f32 / vp.factor(),
                            candidates: found.candidates().iter().copied().collect(),
                        });
                    }
                    candidates_within(
                        &state.grid,
                        needs.query.as_ref().expect("queried above"),
                        world,
                    )
                };
                // Grid filtering uses committed positions; moving sources remain eligible.
                needs.candidates.extend(moving.iter().copied());
                #[cfg(debug_assertions)]
                let _visibility_scope = crate::diagnostics::functions::Scope::enter(
                    crate::diagnostics::functions::Function::ResourceVisibility,
                );
                needs.candidates.retain(|&id| admitted(&state.pool, id));
            }
        }
        let mut roots: Vec<_> = needs
            .candidates
            .iter()
            .copied()
            .filter(|_| may_hold_roots)
            .filter(|id| {
                state.pool.get(*id).is_some_and(|s| {
                    matches!(s.kind, Kind::Instance) || s.visible_image_refs().next().is_some()
                })
            })
            .collect();
        {
            let representatives = super::snapshot_variants::selected_resource_representatives(
                state,
                &needs.candidates,
            );
            for representative in representatives {
                if !needs.candidates.contains(&representative) {
                    roots.push(representative);
                }
            }
        }
        let raster_modifiers = if compositor_only {
            &committed_modifiers
        } else {
            &state.modifiers
        };
        let visible_roots: HashSet<_> = roots
            .iter()
            .copied()
            .filter(|id| {
                node_overlaps_range(
                    &state.pool,
                    raster_modifiers,
                    *id,
                    visible,
                    &state.text_layouts(),
                    vp.scale,
                    vp.dpr,
                )
            })
            .collect();
        {
            #[cfg(debug_assertions)]
            let _sort_scope = crate::diagnostics::functions::Scope::enter(
                crate::diagnostics::functions::Function::ResourceSort,
            );
            priority::prioritize_roots(&mut roots, |id| visible_roots.contains(&id));
        }
        // Occurrence discovery only reads the raster inputs and these ordered
        // roots. A camera crossing may change the base-text region above while
        // leaving every pending occurrence and its image priority valid.
        let same_raster_inputs = needs.key.as_ref().is_some_and(|old| {
            old.scene == key.scene
                && old.modifiers == key.modifiers
                && old.modifier_mode == key.modifier_mode
        });
        let same_grid = needs.key.as_ref().is_some_and(|old| old.grid == key.grid);
        let roots_changed = roots != needs.roots || visible_roots != needs.visible_roots;
        #[cfg(feature = "blood")]
        let restart = crate::blood::checked(|| unsafe {
            crystal_discovery_restart(
                same_raster_inputs,
                same_grid,
                direct_translation,
                roots_changed,
            )
        });
        #[cfg(not(feature = "blood"))]
        let restart = if !same_raster_inputs {
            3
        } else if !same_grid || direct_translation {
            2
        } else {
            u8::from(roots_changed)
        };
        if restart >= 2 {
            // What any root discovered may have changed: discover them all.
            needs.text.restart(
                &state.pool,
                raster_modifiers,
                &mut state.text_override_layout,
                restart == 3,
            );
            needs.discovered.clear();
            needs.root_variants.clear();
            needs.images.clear();
            needs.variants.clear();
            needs.start_walk(roots, visible_roots);
        } else if restart == 1 {
            // Only the camera moved. A root already discovered under these same
            // inputs found exactly what it would find again: keep its images,
            // variants and text, and walk only the roots that are new.
            let current: HashSet<u32> = roots.iter().copied().collect();
            needs.discovered.retain(|root| current.contains(root));
            let kept = &needs.discovered;
            needs.text.restart_keeping(kept);
            needs.root_variants.retain(|root, _| kept.contains(root));
            needs.images.retain(|need| kept.contains(&need.root));
            for need in &mut needs.images {
                need.visible = visible_roots.contains(&need.root);
            }
            needs.variants = needs.root_variants.values().flatten().copied().collect();
            needs.start_walk(roots, visible_roots);
        }
        needs.key = Some(key);
    }
    let raster_modifiers = if compositor_only {
        &committed_modifiers
    } else {
        &state.modifiers
    };
    // Both override resolution and fill inspection yield. Make bounded progress
    // even when earlier frame work has consumed the entire deadline.
    #[cfg(debug_assertions)]
    let _walk_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::ResourceWalk,
    );
    let mut newly_observed_roots = HashSet::new();
    let limit = super::resource_text::discovery_limit();
    #[cfg(feature = "blood")]
    let steps = {
        let host = DiscoveryNeedsHost {
            needs: &mut needs,
            state,
            raster_modifiers,
            newly_observed_roots: &mut newly_observed_roots,
            clock,
        };
        super::resources::discovery_host::lend(host, |handle| {
            crate::blood::checked(|| unsafe { crystal_discovery_needs(handle, deadline, limit) })
        })
        .1
    };
    #[cfg(not(feature = "blood"))]
    let steps = {
        let mut steps = 0u32;
        for step in 0..limit {
            if step > 0 && step % 32 == 0 && clock.now_ms() >= deadline {
                break;
            }
            let action = match &needs.pending {
                Some(node) if !node.images_complete => 0,
                Some(node) if node.text.is_some() => 1,
                Some(_) => 2,
                None if needs.walk.is_some() => 3,
                None => break,
            };
            steps += 1;
            inspect_resource_step(
                &mut needs,
                state,
                raster_modifiers,
                &mut newly_observed_roots,
                action,
            );
        }
        steps
    };
    crate::metrics::with_metrics(|m| {
        m.resource_discovery_steps = m.resource_discovery_steps.saturating_add(steps)
    });
    state.resource_needs = needs;
    if !newly_observed_roots.is_empty() {
        invalidate_resource_roots(state, newly_observed_roots.into_iter().collect());
    }
}

// Advance the selected cursor by one bounded inspection. The storage and
// borrowed scene objects stay here while the scheduler chooses which cursor runs.
fn inspect_resource_step(
    needs: &mut ResourceNeeds,
    state: &RenderState,
    raster_modifiers: &Modifiers,
    newly_observed_roots: &mut HashSet<u32>,
    action: u8,
) {
    match action {
        0 => {
            let mut pending = needs.pending.take().expect("pending image inspection");
            match pending.images.advance(&pending.resources, &state.pool) {
                Some(image) => {
                    if let Some(image) = image {
                        needs.images.push(ImageNeed {
                            root: pending.root,
                            asset: image.asset_id,
                            fit: image.fit,
                            width: pending.width,
                            height: pending.height,
                            visible: pending.visible,
                        });
                        if needs
                            .users
                            .entry(pending.root)
                            .or_default()
                            .insert(image.asset_id)
                        {
                            // Authored image users receive changes directly from the
                            // shape index, even before camera discovery reaches them.
                            // A newly resolved instance can still hold a fallback bake.
                            if state
                                .pool
                                .get(pending.root)
                                .is_some_and(|s| matches!(s.kind, Kind::Instance))
                            {
                                newly_observed_roots.insert(pending.root);
                            }
                        }
                        needs
                            .observed_images
                            .entry(pending.root)
                            .or_default()
                            .insert(image.asset_id);
                    }
                }
                None => pending.images_complete = true,
            }
            needs.pending = Some(pending);
        }
        1 => {
            let mut pending = needs.pending.take().expect("pending text inspection");
            let mut cursor = pending.text.take().expect("text inspection cursor");
            let step = cursor.advance(&state.pool);
            if !pending.text_identity_checked && cursor.text_identity_ready() {
                pending.text_identity_checked = true;
                if needs.text.reuse_identity(
                    pending.root,
                    &cursor,
                    &state.pool,
                    raster_modifiers,
                    &state.text_override_layout,
                ) {
                    return;
                }
            }
            match step {
                ResourceOccurrenceStep::Complete {
                    working_bytes: Some(bytes),
                } => {
                    needs.text.admit(
                        pending.root,
                        &cursor,
                        bytes,
                        &state.pool,
                        raster_modifiers,
                        &state.text_override_layout,
                    );
                }
                ResourceOccurrenceStep::Complete {
                    working_bytes: None,
                } => {
                    needs.text.fail(pending.root, TextFailure::MissingInput);
                }
                ResourceOccurrenceStep::Overflow => {
                    needs.text.fail(pending.root, TextFailure::PayloadOverflow);
                }
                _ => {
                    pending.text = Some(cursor);
                    needs.pending = Some(pending);
                }
            }
        }
        2 => {
            needs.pending = None;
        }
        3 => {
            let Some(walk) = needs.walk.as_mut() else {
                return;
            };
            match walk.advance_with_modifiers(
                &state.pool,
                &needs.walk_roots,
                Some(raster_modifiers),
            ) {
                Ok(EffectiveOccurrenceResourceStep::Inspected) => {}
                Ok(EffectiveOccurrenceResourceStep::Node(node)) => {
                    needs.enter_root(node.root_id);
                    if let Some(variant) = node.occurrence.variant {
                        needs.variants.insert(variant);
                        needs
                            .root_variants
                            .entry(node.root_id)
                            .or_default()
                            .insert(variant);
                    }
                    // Instance appearance is applied to its variant root, not drawn
                    // as an additional body on the instance itself.
                    if state
                        .pool
                        .get(node.source_id)
                        .is_some_and(|s| matches!(s.kind, Kind::Instance))
                    {
                        return;
                    }
                    // Use transformed axis lengths, not the rotated AABB, for upload
                    // resolution. This includes inherited shear/reflection while
                    // avoiding rotation-dependent texture size changes.
                    let x = node.world.map_vector(node.local.w, 0.0);
                    let y = node.world.map_vector(0.0, node.local.h);
                    let text = if state
                        .pool
                        .get(node.source_id)
                        .is_some_and(|s| matches!(s.kind, Kind::Text))
                        && node.occurrence.resources.text(&state.pool).is_some()
                    {
                        if node.occurrence.resources.uses_base_text_layout(
                            &state.pool,
                            raster_modifiers,
                            node.source_id,
                            node.occurrence.text_source,
                        ) {
                            None
                        } else {
                            ResourceOccurrenceCursor::for_text(
                                node.source_id,
                                node.occurrence.text_source,
                                node.occurrence.component_text.map(str::len).unwrap_or(0),
                                node.occurrence.resources.clone(),
                                &state.pool,
                            )
                        }
                    } else {
                        None
                    };
                    needs.pending = Some(PendingNode {
                        root: node.root_id,
                        resources: node.occurrence.resources,
                        width: x.0.hypot(x.1),
                        height: y.0.hypot(y.1),
                        visible: needs.visible_roots.contains(&node.root_id),
                        images: crate::render::paint::ImageResourceCursor::default(),
                        images_complete: false,
                        text,
                        text_identity_checked: false,
                    });
                }
                Ok(EffectiveOccurrenceResourceStep::Complete) => {
                    // Publish exact ownership only once the complete root set has
                    // been inspected. Interrupted plans retain every observed edge.
                    for root in &needs.roots {
                        if let Some(assets) = needs.observed_images.get(root).cloned() {
                            needs.users.insert(*root, assets);
                        } else {
                            needs.users.remove(root);
                        }
                    }
                    needs.complete = true;
                    needs.walk = None;
                    needs.walking_root = None;
                    let walked = std::mem::take(&mut needs.walk_roots);
                    needs.discovered.extend(walked);
                }
                Err(_) => {
                    needs.failed = true;
                    needs.walk = None;
                }
            }
        }
        _ => unreachable!("invalid resource discovery action"),
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct DiscoveryNeedState {
    pending: bool,
    images_complete: bool,
    text: bool,
    walking: bool,
}

#[cfg(feature = "blood")]
struct DiscoveryNeedsHost<'a> {
    needs: &'a mut ResourceNeeds,
    state: &'a RenderState,
    raster_modifiers: &'a Modifiers,
    newly_observed_roots: &'a mut HashSet<u32>,
    clock: &'a dyn Clock,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_discovery_needs(host: usize, deadline: f64, limit: usize) -> u32;
    fn crystal_discovery_restart(
        raster_matches: bool,
        grid_matches: bool,
        translating: bool,
        roots_changed: bool,
    ) -> u8;
    fn crystal_discovery_invalidate_users(host: usize, content: bool);
    fn crystal_discovery_repaint(
        host: usize,
        roots: *const u32,
        len: usize,
        invalidate_commands: bool,
    );

}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_needs_now(handle: usize) -> f64 {
    // SAFETY: this synchronous export passes back its own discovery host.
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryNeedsHost<'_>| {
            host.clock.now_ms()
        })
    }
    .unwrap_or(f64::INFINITY)
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_needs_state(handle: usize, out: *mut DiscoveryNeedState) -> bool {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryNeedsHost<'_>| {
            let node = host.needs.pending.as_ref();
            out.write(DiscoveryNeedState {
                pending: node.is_some(),
                images_complete: node.is_some_and(|node| node.images_complete),
                text: node.is_some_and(|node| node.text.is_some()),
                walking: host.needs.walk.is_some(),
            });
        })
    }
    .is_some()
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_needs_step(handle: usize, action: u8) -> bool {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryNeedsHost<'_>| {
            inspect_resource_step(
                host.needs,
                host.state,
                host.raster_modifiers,
                host.newly_observed_roots,
                action,
            );
        })
    }
    .is_some()
}

/// What the users of a resource see change.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum ResourceChange {
    /// Different pixels: a registration, a removal, or an image replacing its
    /// placeholder.
    Content,
    /// The same picture at another resolution: a settled zoom's resample or a
    /// detail.
    Resolution,
}

/// Resource readiness/replacement invalidates every previously observed user,
/// including cached users outside the current region. Existing variant ownership
/// propagation remains the authority for nested/shared snapshot invalidation.
pub(super) fn invalidate_resource_users(
    state: &mut RenderState,
    asset: u32,
    change: ResourceChange,
) {
    // Local and handoff commands may retain a placeholder or a replaced texture.
    // Registration AND actual upload/readiness transitions enter this owner.
    #[cfg(feature = "blood")]
    {
        let host = InvalidationHost { state, asset };
        super::resources::discovery_host::lend(host, |handle| {
            crate::blood::checked(|| unsafe {
                crystal_discovery_invalidate_users(handle, change == ResourceChange::Content)
            });
        });
    }
    #[cfg(not(feature = "blood"))]
    {
        match change {
            ResourceChange::Content => state.invalidate_paint_commands(),
            ResourceChange::Resolution => state.release_paint_commands(),
        }
        release_text_image_paints(state, asset);
        repaint_image_users(state, asset);
    }
}

#[cfg(feature = "blood")]
struct InvalidationHost<'a> {
    state: &'a mut RenderState,
    asset: u32,
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_invalidation_step(handle: usize, action: u8) -> bool {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut InvalidationHost<'_>| {
            match action {
                0 => host.state.invalidate_paint_commands(),
                1 => host.state.release_paint_commands(),
                2 => release_text_image_paints(host.state, host.asset),
                3 => repaint_image_users(host.state, host.asset),
                _ => unreachable!("invalid resource invalidation action"),
            }
        })
    }
    .is_some()
}

fn repaint_image_users(state: &mut RenderState, asset: u32) {
    let mut roots: HashSet<_> = state.pool.authored_image_users(asset).collect();
    roots.extend(
        state
            .resource_needs
            .users
            .iter()
            .filter_map(|(id, assets)| assets.contains(&asset).then_some(*id)),
    );
    let roots: Vec<_> = roots.into_iter().collect();
    repaint_resource_roots(state, &roots, false);
}

/// Paint variants own image handles, so release them before replacing or
/// evicting the asset. Retained text keeps canonical shaping only.
pub(super) fn release_text_image_paints(state: &mut RenderState, asset: u32) {
    for cached in state.text_layout.values_mut() {
        crate::render::text::release_text_paints_for_image(cached, asset);
    }
    for cached in state.text_override_layout.values_mut() {
        crate::render::text::release_text_paints_for_image(cached, asset);
    }
}

/// Both new dependency publication and texture replacement refresh through the
/// same root/variant ownership path, as do program definition changes. Batch
/// roots so discovery does not rescan every asset user once per newly observed
/// edge.
pub(super) fn invalidate_resource_roots(state: &mut RenderState, roots: Vec<u32>) {
    repaint_resource_roots(state, &roots, true);
}

#[cfg(feature = "blood")]
fn repaint_resource_roots(state: &mut RenderState, roots: &[u32], invalidate_commands: bool) {
    let host = DiscoveryRepaintHost {
        state,
        roots,
        variants: HashSet::new(),
    };
    super::resources::discovery_host::lend(host, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_discovery_repaint(handle, roots.as_ptr(), roots.len(), invalidate_commands)
        });
    });
}

#[cfg(feature = "blood")]
struct DiscoveryRepaintHost<'a> {
    state: &'a mut RenderState,
    roots: &'a [u32],
    variants: HashSet<u32>,
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_repaint_step(handle: usize, action: u8, root: u32) -> bool {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryRepaintHost<'_>| {
            match action {
                0 => host.state.invalidate_paint_commands(),
                1 => {
                    if let Some(variant) = instance_variant(host.state, root) {
                        host.variants.insert(variant);
                    }
                }
                2 => repaint_variant_users(
                    host.state,
                    host.roots,
                    std::mem::take(&mut host.variants),
                ),
                3 => super::tiles::update_subtrees_tiles(host.state, host.roots),
                _ => unreachable!("invalid resource repaint action"),
            }
        })
    }
    .is_some()
}

#[cfg(not(feature = "blood"))]
fn repaint_resource_roots(state: &mut RenderState, roots: &[u32], invalidate_commands: bool) {
    if roots.is_empty() {
        return;
    }
    if invalidate_commands {
        state.invalidate_paint_commands();
    }
    let mut variants = HashSet::new();
    for &id in roots {
        if let Some(variant) = instance_variant(state, id) {
            variants.insert(variant);
        }
    }
    repaint_variant_users(state, roots, variants);
    super::tiles::update_subtrees_tiles(state, roots);
}

fn instance_variant(state: &RenderState, root: u32) -> Option<u32> {
    state
        .pool
        .get(root)
        .and_then(|shape| shape.instance_variant)
}

fn repaint_variant_users(state: &mut RenderState, roots: &[u32], variants: HashSet<u32>) {
    let applied = crate::scene::apply_delta_v2::AppliedDelta {
        upserted: roots.to_vec(),
        dirty_variants: variants.into_iter().collect(),
        ..Default::default()
    };
    let variants = super::delta::stale_variants(state, &applied);
    super::delta::invalidate_variants_and_repaint_instances(state, variants);
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::{SECTION_BIT_FILLS, SECTION_BIT_IMAGE};
    use crate::render::{InstantClock, Viewport};
    use crate::scene::paint_data::{Fill, ImageRef, Paint};
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Shape};
    use crate::scene::shapes_pool::ROOT_PARENT;

    #[test]
    fn geometry_only_skips_discovery_and_resumes_after_an_image_edit() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 256.,
                surface_h: 128.,
                ..Default::default()
            },
        );
        let mut shape = Shape {
            id: 1,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            x: 20.,
            y: 20.,
            w: 16.,
            h: 16.,
            ..Default::default()
        };
        let clock = InstantClock::new();
        let before = test_spatial_queries();
        state.apply_edit_for_test(vec![shape.clone()], &[]);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_eq!(test_spatial_queries(), before);
        assert!(state.resource_needs.complete);
        let plain = shape.clone();
        shape.kind = Kind::Image;
        shape.image = Some(ImageRef {
            asset_id: 42,
            ..Default::default()
        });
        state.apply_edit_for_test(vec![shape], &[]);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_eq!(state.resource_needs.images.len(), 1);
        state.apply_edit_for_test(vec![plain], &[]);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert!(state.resource_needs.images.is_empty());
        assert!(state.resource_needs.query.is_none());
        assert!(state.resource_needs.complete);
    }

    #[test]
    fn authored_image_invalidation_follows_asset_changes_even_before_discovery() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 256.,
                surface_h: 128.,
                ..Default::default()
            },
        );
        state.pool.upsert(Shape {
            id: 1,
            parent: ROOT_PARENT,
            kind: Kind::Image,
            x: 20.,
            y: 20.,
            w: 16.,
            h: 16.,
            image: Some(ImageRef {
                asset_id: 42,
                ..Default::default()
            }),
            ..Default::default()
        });
        super::super::tiles::reindex_grid(&mut state);
        state.grid.take_dirty();
        state.register_asset_rgba(42, vec![255, 0, 0, 255], 1, 1);
        assert!(
            state.grid.take_dirty().contains(&(0, 0)),
            "arrival must reach an undiscovered authored consumer"
        );
        prepare_resource_needs(&mut state, &InstantClock::new(), f64::MAX);
        assert_eq!(state.resource_needs.images.len(), 1);
        assert!(
            state.grid.take_dirty().is_empty(),
            "learning an existing authored dependency must not repaint its pixels"
        );
    }

    #[test]
    fn camera_crossings_preserve_progress_for_the_same_visible_resources() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 256.,
                surface_h: 128.,
                ..Default::default()
            },
        );
        for id in 1..=64 {
            state.pool.upsert(Shape {
                id,
                parent: ROOT_PARENT,
                kind: Kind::Image,
                x: 30.,
                y: 30.,
                w: 10.,
                h: 10.,
                image: Some(ImageRef {
                    asset_id: id,
                    ..Default::default()
                }),
                ..Default::default()
            });
        }
        super::super::tiles::reindex_grid(&mut state);
        let clock = InstantClock::new();
        let mut previous_range = None;
        for step in 0..100 {
            let x = if step % 2 == 0 { -12. } else { 12. };
            state.set_viewport(x, 0., 1., 256., 128., 1.);
            prepare_resource_needs(&mut state, &clock, 0.);
            let needs = &state.resource_needs;
            let visible = needs.key.as_ref().unwrap().visible;
            assert_ne!(previous_range, Some(visible));
            previous_range = Some(visible);
            assert_eq!(needs.visible_roots.len(), 64);
        }
        assert!(
            state.resource_needs.complete,
            "camera motion restarted unfinished work"
        );
        assert_eq!(state.resource_needs.images.len(), 64);
        state.set_viewport(10_000., 0., 1., 256., 128., 1.);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert!(state.resource_needs.images.is_empty());
    }

    #[test]
    fn a_camera_move_discovers_only_the_roots_it_brings_in() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 256.,
                surface_h: 128.,
                ..Default::default()
            },
        );
        // An instance of a variant holding an image, and plain images, side by
        // side along x: panning changes which of them are visible.
        state.pool.upsert(Shape {
            id: 500,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 0.,
            y: 2000.,
            w: 20.,
            h: 20.,
            ..Default::default()
        });
        state.pool.upsert(Shape {
            id: 501,
            parent: 500,
            kind: Kind::Image,
            x: 0.,
            y: 0.,
            w: 20.,
            h: 20.,
            image: Some(ImageRef {
                asset_id: 900,
                ..Default::default()
            }),
            ..Default::default()
        });
        for i in 0..24u32 {
            let x = i as f32 * 40.;
            if i % 4 == 0 {
                state.pool.upsert(Shape {
                    id: 100 + i,
                    parent: ROOT_PARENT,
                    kind: Kind::Instance,
                    x,
                    y: 30.,
                    w: 20.,
                    h: 20.,
                    instance_variant: Some(500),
                    ..Default::default()
                });
            } else {
                state.pool.upsert(Shape {
                    id: 100 + i,
                    parent: ROOT_PARENT,
                    kind: Kind::Image,
                    x,
                    y: 30.,
                    w: 20.,
                    h: 20.,
                    image: Some(ImageRef {
                        asset_id: 1 + i,
                        ..Default::default()
                    }),
                    ..Default::default()
                });
            }
        }
        super::super::tiles::reindex_grid(&mut state);
        let clock = InstantClock::new();
        let steps = |state: &mut RenderState, x: f32| {
            state.set_viewport(x, 0., 1., 256., 128., 1.);
            crate::metrics::reset_frame_metrics();
            prepare_resource_needs(state, &clock, f64::MAX);
            assert!(state.resource_needs.complete);
            crate::metrics::frame_metrics().resource_discovery_steps
        };
        let first = steps(&mut state, 0.);
        let roots = state.resource_needs.roots.clone();
        let images: HashSet<_> = state
            .resource_needs
            .images
            .iter()
            .map(|n| n.asset)
            .collect();
        assert!(
            first as usize > roots.len(),
            "the first plan walks every root"
        );
        // Small pans: the visible roots change, the roots do not.
        let mut visible_changed = false;
        for x in [-300., -600., -300., 0.] {
            let before = state.resource_needs.visible_roots.clone();
            let taken = steps(&mut state, x);
            visible_changed |= before != state.resource_needs.visible_roots;
            assert_eq!(state.resource_needs.roots.len(), roots.len());
            assert!(
                taken <= 1,
                "a pan over discovered roots walks none of them ({taken} steps)"
            );
            let now: HashSet<_> = state
                .resource_needs
                .images
                .iter()
                .map(|n| n.asset)
                .collect();
            assert_eq!(now, images, "kept roots keep their images");
            for need in &state.resource_needs.images {
                assert_eq!(
                    need.visible,
                    state.resource_needs.visible_roots.contains(&need.root)
                );
            }
            assert!(state.resource_needs.variants.contains(&500));
        }
        assert!(
            visible_changed,
            "the pans must move roots across the visible range"
        );
        // A scene edit invalidates what was discovered: everything is walked again.
        let mut moved = state.pool.get(101).unwrap().clone();
        moved.y += 1.;
        state.pool.upsert(moved);
        super::super::tiles::reindex_grid(&mut state);
        assert!(steps(&mut state, 0.) as usize > roots.len());
    }

    #[test]
    fn preparation_tracks_consumers_and_edits_without_admitting_plain_or_hidden_geometry() {
        let (ctx, screen) =
            crate::platform::metal::offscreen_pair(256, 128).expect("real Metal required");
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 256.,
                surface_h: 128.,
                ..Default::default()
            },
        );
        crate::testing::configure_test_background(&mut state);
        let shape = |id, parent| Shape {
            id,
            parent,
            w: 40.,
            h: 40.,
            ..Default::default()
        };
        state.pool.upsert(shape(1, ROOT_PARENT));
        state.pool.upsert(Shape {
            visible: false,
            ..shape(2, ROOT_PARENT)
        });
        let image_fill = |asset_id| Fill {
            visible: true,
            opacity: 1.,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: Paint::Image {
                image: ImageRef {
                    asset_id,
                    ..Default::default()
                },
            },
        };
        state.pool.upsert(Shape {
            fills: vec![image_fill(99)],
            ..shape(3, 2)
        });
        state.pool.upsert(Shape {
            fills: vec![image_fill(7)],
            ..shape(4, ROOT_PARENT)
        });
        state.pool.upsert(Shape {
            kind: Kind::Text,
            text: Some(Default::default()),
            ..shape(5, ROOT_PARENT)
        });
        state.pool.upsert(Shape {
            kind: Kind::Instance,
            instance_variant: Some(8),
            ..shape(6, ROOT_PARENT)
        });
        state.pool.upsert(Shape {
            x: 20_000.,
            kind: Kind::Frame,
            ..shape(8, ROOT_PARENT)
        });
        state.pool.upsert(Shape {
            fills: vec![image_fill(9)],
            ..shape(9, 8)
        });
        super::super::tiles::reindex_grid(&mut state);
        let clock = crate::render::InstantClock::new();
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_eq!(state.resource_needs.candidates, HashSet::from([4, 5, 6]));
        let assets: HashSet<_> = state
            .resource_needs
            .images
            .iter()
            .map(|need| need.asset)
            .collect();
        assert_eq!(
            assets,
            HashSet::from([7, 9]),
            "instance resources and image fills are both needed"
        );
        state.pool.upsert(Shape {
            fills: vec![image_fill(8)],
            ..shape(1, ROOT_PARENT)
        });
        state.pool.upsert(shape(4, ROOT_PARENT));
        super::super::tiles::reindex_grid(&mut state);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_eq!(state.resource_needs.candidates, HashSet::from([1, 5, 6]));
        let assets: HashSet<_> = state
            .resource_needs
            .images
            .iter()
            .map(|need| need.asset)
            .collect();
        assert_eq!(assets, HashSet::from([8, 9]));
    }

    #[test]
    fn normalized_resources_can_replace_or_introduce_image_dependencies() {
        for source_has_image in [true, false] {
            let (ctx, screen) =
                crate::platform::metal::offscreen_pair(256, 128).expect("real Metal required");
            let mut state = RenderState::new(
                ctx,
                screen,
                Viewport {
                    surface_w: 256.0,
                    surface_h: 128.0,
                    ..Default::default()
                },
            );
            crate::testing::configure_test_background(&mut state);
            let shape = |id, parent, kind, x| Shape {
                id,
                parent,
                kind,
                x,
                w: 80.0,
                h: 80.0,
                ..Default::default()
            };
            state
                .pool
                .upsert(shape(10, ROOT_PARENT, Kind::Frame, 20_000.0));
            let mut image = shape(
                11,
                10,
                if source_has_image {
                    Kind::Image
                } else {
                    Kind::Rect
                },
                0.0,
            );
            image.image = source_has_image.then_some(ImageRef {
                asset_id: 7,
                ..Default::default()
            });
            state.pool.upsert(image);
            let mut instance = shape(20, ROOT_PARENT, Kind::Instance, 0.0);
            instance.instance_variant = Some(10);
            instance.instance_overrides = Some(InstanceOverrides {
                hash: 1,
                records: vec![InstanceNodeOverride {
                    source_id: 11,
                    section_mask: if source_has_image {
                        SECTION_BIT_IMAGE | SECTION_BIT_FILLS
                    } else {
                        SECTION_BIT_FILLS
                    },
                    image: source_has_image.then_some(ImageRef {
                        asset_id: 8,
                        ..Default::default()
                    }),
                    fills: vec![Fill {
                        paint: Paint::Image {
                            image: ImageRef {
                                asset_id: 9,
                                ..Default::default()
                            },
                        },
                        visible: true,
                        blend_mode: crate::scene::paint_data::BlendMode::Normal,
                        opacity: 1.0,
                    }],
                    ..Default::default()
                }],
            });
            state.pool.upsert(instance);
            super::super::tiles::update_subtree_tiles(&mut state, 10);
            super::super::tiles::update_subtree_tiles(&mut state, 20);
            for id in [7, 8, 9] {
                state.register_asset_rgba(id, vec![224, 32, 32, 255], 1, 1);
            }
            for _ in 0..24 {
                state.render(16.0, &InstantClock::new());
            }
            assert!(state.resource_needs.complete);
            assert_eq!(
                state.resource_needs.users[&20],
                if source_has_image {
                    HashSet::from([8, 9])
                } else {
                    HashSet::from([9])
                }
            );
            assert!(!state.asset_texture_resident(7));
            assert_eq!(state.asset_texture_resident(8), source_has_image);
            assert!(state.asset_texture_resident(9));
            assert!(state.resource_needs.variants.contains(&10));
            let groups = state.instance_groups.clone().unwrap();
            state.set_viewport(-100.0, 0.0, 1.0, 256.0, 128.0, 1.0);
            state.render(16.0, &InstantClock::new());
            assert!(
                std::sync::Arc::ptr_eq(&groups, state.instance_groups.as_ref().unwrap()),
                "camera changes must not rebuild structural groups"
            );
        }
    }

    /// Catching the plan up over scene edits must give exactly the candidates
    /// a fresh plan finds, across inserts, moves, reparents, visibility and
    /// kind flips, removals, a blur arriving, image users, asset registration
    /// and unregistration, zoom and camera crossings, and a blur toggled on an
    /// off-screen variant, or a layer inside it, whose instances are in view.
    #[test]
    fn edits_caught_up_give_the_candidates_a_fresh_plan_finds() {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
        let (ctx, screen) = crate::platform::metal::offscreen_pair(512, 256).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 512.,
                surface_h: 256.,
                ..Default::default()
            },
        );
        let text = |id, parent, x: f32, y: f32| Shape {
            id,
            parent,
            kind: Kind::Text,
            x,
            y,
            w: 30.,
            h: 12.,
            text: Some(Default::default()),
            ..Default::default()
        };
        let frame = |id, x: f32, y: f32| Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x,
            y,
            w: 120.,
            h: 80.,
            ..Default::default()
        };
        let mut seed = Vec::new();
        // Frame → group → texts: a move or hide of the frame reaches the
        // texts only through a node the edit did not write.
        for f in 0..6u32 {
            seed.push(frame(100 + f, f as f32 * 160. - 200., 40.));
            seed.push(Shape {
                parent: 100 + f,
                x: 4.,
                y: 4.,
                ..frame(200 + f, 0., 0.)
            });
            for t in 0..3u32 {
                seed.push(text(1000 + f * 10 + t, 200 + f, 8., 8. + t as f32 * 20.));
            }
        }
        // A variant far off-screen drawn by instances in view: its blur
        // reaches the view only through them.
        seed.push(Shape {
            id: 90,
            ..frame(90, 20_000., 40.)
        });
        seed.push(Shape {
            parent: 90,
            x: 4.,
            y: 4.,
            ..frame(89, 0., 0.)
        });
        for i in 0..3u32 {
            seed.push(Shape {
                id: 91 + i,
                kind: Kind::Instance,
                instance_variant: Some(90),
                ..frame(91 + i, i as f32 * 200. - 100., 160.)
            });
        }
        state.apply_edit_for_test(seed, &[]);
        let clock = InstantClock::new();
        let mut rng = 0x2545_f491_u32;
        let mut next = move |n: u32| {
            rng ^= rng << 13;
            rng ^= rng >> 17;
            rng ^= rng << 5;
            rng % n
        };
        let mut fresh_id = 5000;
        let mut queries_saved = 0;
        for step in 0..400 {
            let live: Vec<u32> = state.pool.ids().collect();
            let pick = live[next(live.len() as u32) as usize];
            let mut upserts = Vec::new();
            let mut removes = Vec::new();
            match next(14) {
                12 | 13 => {
                    let Some(mut variant) =
                        state.pool.get(if step % 2 == 0 { 90 } else { 89 }).cloned()
                    else {
                        continue;
                    };
                    variant.effects = if variant.effects.is_empty() {
                        vec![Effect {
                            kind: EffectKind::BackgroundBlur,
                            visible: true,
                            blend_mode: BlendMode::Normal,
                            rgba: 0,
                            offset: (0., 0.),
                            radius: 40.,
                            spread: 0.,
                            program: None,
                        }]
                    } else {
                        Vec::new()
                    };
                    upserts.push(variant);
                }
                9 => {
                    // An image user: a root, with its own resource walk.
                    fresh_id += 1;
                    let parent = 200 + next(6);
                    if state.pool.get(parent).is_some() {
                        upserts.push(Shape {
                            id: fresh_id,
                            parent,
                            kind: Kind::Image,
                            x: 40.,
                            y: 10.,
                            w: 20.,
                            h: 20.,
                            image: Some(ImageRef {
                                asset_id: 1 + next(3),
                                ..Default::default()
                            }),
                            ..Default::default()
                        });
                    }
                }
                10 => {
                    let asset = 1 + next(3);
                    if next(2) == 0 {
                        state.register_asset_rgba(asset, vec![255, 0, 0, 255], 1, 1);
                    } else {
                        state.unregister_asset(asset);
                    }
                }
                11 => {
                    let scale = [0.5, 1., 2.][next(3) as usize];
                    state.set_viewport(next(300) as f32 - 150., 0., scale, 512., 256., 1.);
                }
                0 | 1 => {
                    fresh_id += 1;
                    let parent = if next(2) == 0 {
                        ROOT_PARENT
                    } else {
                        100 + next(6)
                    };
                    if state.pool.get(parent).is_some() || parent == ROOT_PARENT {
                        upserts.push(text(
                            fresh_id,
                            parent,
                            next(900) as f32 - 300.,
                            next(400) as f32 - 50.,
                        ));
                    }
                }
                2 => {
                    let mut shape = state.pool.get(pick).unwrap().clone();
                    shape.x += next(300) as f32 - 150.;
                    upserts.push(shape);
                }
                3 => {
                    let mut shape = state.pool.get(pick).unwrap().clone();
                    shape.visible = !shape.visible;
                    upserts.push(shape);
                }
                4 => {
                    let mut shape = state.pool.get(pick).unwrap().clone();
                    if shape.text.take().is_some() {
                        shape.kind = Kind::Rect;
                    } else if state.pool.children_of(pick).is_empty() {
                        shape.kind = Kind::Text;
                        shape.text = Some(Default::default());
                    }
                    upserts.push(shape);
                }
                5 if step % 7 == 0 => removes.push(pick),
                6 => {
                    let target = 100 + next(6);
                    let mut shape = state.pool.get(pick).unwrap().clone();
                    if state.pool.get(target).is_some()
                        && !state.pool.would_create_parent_cycle(pick, target)
                        && shape.parent != target
                    {
                        shape.parent = target;
                        upserts.push(shape);
                    }
                }
                7 if step % 50 == 0 => {
                    let mut shape = state.pool.get(pick).unwrap().clone();
                    shape.effects = vec![Effect {
                        kind: EffectKind::Blur,
                        visible: next(2) == 0,
                        blend_mode: BlendMode::Normal,
                        rgba: 0,
                        offset: (0., 0.),
                        radius: 12.,
                        spread: 0.,
                        program: None,
                    }];
                    upserts.push(shape);
                }
                _ => {
                    let x = next(600) as f32 - 300.;
                    state.set_viewport(x, 0., 1., 512., 256., 1.);
                }
            }
            if !upserts.is_empty() || !removes.is_empty() {
                state.apply_edit_for_test(upserts, &removes);
            }
            let queries = test_spatial_queries();
            prepare_resource_needs(&mut state, &clock, f64::MAX);
            if test_spatial_queries() == queries {
                queries_saved += 1;
            }
            let plan = |needs: &ResourceNeeds| {
                let images: HashSet<_> = needs
                    .images
                    .iter()
                    .map(|n| (n.root, n.asset, n.visible))
                    .collect();
                let roots: HashSet<_> = needs.roots.iter().copied().collect();
                (
                    needs.candidates.clone(),
                    roots,
                    needs.visible_roots.clone(),
                    images,
                    needs.complete,
                )
            };
            let caught_up = plan(&state.resource_needs);
            let kept = std::mem::take(&mut state.resource_needs);
            prepare_resource_needs(&mut state, &clock, f64::MAX);
            assert_eq!(caught_up, plan(&state.resource_needs), "step {step}");
            state.resource_needs = kept;
        }
        assert!(
            queries_saved > 100,
            "edits must be caught up, not re-queried ({queries_saved})"
        );
    }

    /// Where no catch-up can apply, edits are not journaled at all; an edit
    /// stream far from the view is caught up without re-testing its nodes.
    #[test]
    fn journaling_costs_nothing_where_catch_up_cannot_apply() {
        use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 256.,
                surface_h: 128.,
                ..Default::default()
            },
        );
        let text = |id, x: f32| Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            x,
            y: 10.,
            w: 30.,
            h: 12.,
            text: Some(Default::default()),
            ..Default::default()
        };
        let clock = InstantClock::new();
        state.apply_edit_for_test(vec![text(1, 10.)], &[]);
        prepare_resource_needs(&mut state, &clock, f64::MAX);

        // A stream far outside a sparse view: re-testing it would cost more
        // than querying the view, so the view is queried.
        for step in 0..20u32 {
            let queries = test_spatial_queries();
            let batch: Vec<_> = (0..200)
                .map(|k| text(100 + step * 200 + k, 50_000. + k as f32))
                .collect();
            state.apply_edit_for_test(batch, &[]);
            prepare_resource_needs(&mut state, &clock, f64::MAX);
            assert_eq!(state.resource_needs.candidates, HashSet::from([1]));
            assert_eq!(test_spatial_queries(), queries + 1);
        }
        // A small edit is caught up without a query.
        let queries = test_spatial_queries();
        state.apply_edit_for_test(vec![text(9, 70.)], &[]);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_eq!(state.resource_needs.candidates, HashSet::from([1, 9]));
        assert_eq!(test_spatial_queries(), queries);

        // A parent with more children than a catch-up re-tests drops the journal.
        let parent = Shape {
            id: 90_000,
            kind: Kind::Frame,
            x: 60_000.,
            w: 10.,
            h: 10.,
            ..Default::default()
        };
        let children: Vec<_> = (0..SCENE_EDIT_LIMIT as u32 + 1)
            .map(|k| Shape {
                parent: 90_000,
                ..text(100_000 + k, 0.)
            })
            .collect();
        state.apply_edit_for_test(
            std::iter::once(parent.clone()).chain(children).collect(),
            &[],
        );
        assert!(state.resource_needs.edits.is_none());
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        state.apply_edit_for_test(
            vec![Shape {
                x: 61_000.,
                ..parent
            }],
            &[],
        );
        assert!(
            state.resource_needs.edits.is_none(),
            "a subtree past the limit is not collected"
        );

        // A blur in view gives the query a bleed margin: nothing is journaled.
        state.apply_edit_for_test(
            vec![Shape {
                effects: vec![Effect {
                    kind: EffectKind::Blur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    rgba: 0,
                    offset: (0., 0.),
                    radius: 12.,
                    spread: 0.,
                    program: None,
                }],
                ..text(2, 40.)
            }],
            &[],
        );
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_ne!(state.resource_needs.query.as_ref().unwrap().bleed, 0.0);
        state.apply_edit_for_test(vec![text(3, 60.)], &[]);
        assert!(state.resource_needs.edits.is_none());
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert_eq!(state.resource_needs.candidates, HashSet::from([1, 2, 3, 9]));
    }
}

/// Drain only the current plan's effective text. A single paragraph layout is
/// atomic; check the shared frame deadline after each job, with one progress
/// unit guaranteed like the existing base layout batch.
pub(super) fn layout_resource_text(state: &mut RenderState, clock: &impl Clock, deadline: f64) {
    #[cfg(debug_assertions)]
    let _pass = crate::diagnostics::PassGuard::begin(crate::diagnostics::Pass::Overrides);
    let mut needs = std::mem::take(&mut state.resource_needs);
    let limit = super::resource_text::layout_limit();
    let mut budget = super::text_nodes::TextPreparationBudget {
        spent: 0,
        deadline_ms: deadline,
        max_work: limit as u32,
        min_progress: 1,
        hard_extra_ms: 0.0,
    };
    let paints = super::text_overrides::refresh_effective_text_paints(
        &state.pool,
        &state.fonts,
        &super::providers::DecodedAssets(&state.assets),
        &mut state.text_override_layout,
        &mut budget,
        || clock.now_ms(),
    );
    needs.text.paint_pending = !paints.deferred.is_empty();
    let mut arrived = paints.changed;
    while let Some(queued) = needs.text.jobs.front() {
        let key = (queued.node, queued.key);
        if state.text_override_layout.contains_key(&key) {
            needs.text.jobs.pop_front();
            continue;
        }
        if !budget.admit(clock.now_ms()) {
            break;
        }
        let job = needs.text.jobs.pop_front().expect("inspected queued text");
        // Rebuild is performed before this call at the existing resource stage;
        // no queued locator may be interpreted against a different revision.
        debug_assert!(job.key.inputs_current(&state.pool, job.node));
        if super::text_overrides::layout_effective_override_text_job(
            &state.pool,
            &state.fonts,
            &super::providers::DecodedAssets(&state.assets),
            &job,
            &mut state.text_override_layout,
        ) {
            arrived.insert(key);
        } else {
            needs.text.failed_keys.insert(key);
        }
    }
    // One ownership scan per batch, not one full scan per arriving paragraph.
    let mut dirty_roots = std::mem::take(&mut needs.text.newly_observed_roots);
    if !arrived.is_empty() {
        needs.text.add_arrival_roots(&arrived, &mut dirty_roots);
    }
    if needs.complete {
        needs
            .text
            .publish(&needs.roots, &state.pool, &mut state.text_override_layout);
    }
    state.resource_needs = needs;
    if !dirty_roots.is_empty() {
        invalidate_resource_roots(state, dirty_roots.into_iter().collect());
    }
}
