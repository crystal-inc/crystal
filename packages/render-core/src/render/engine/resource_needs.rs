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
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{ShapeSource, ROOT_PARENT};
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
    fn covers_region(&self, scene: u64, grid: u64, mode: u8, modifiers: u64, factor: f32, world: Bounds) -> bool {
        self.scene == scene && self.grid == grid && self.modifier_mode == mode && self.modifiers == modifiers
            && self.factor == factor && covers(self.world, world)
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
    let (mode, modifiers) = if state.compositor_translation.is_some() { (1, 0) } else { (0, state.modifiers.revision()) };
    query.covers_region(state.pool.scene_revision(), state.grid.membership_revision(),
        mode, modifiers, factor, range_world(range, factor)).then_some(&query.candidates)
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
    let range = world_to_tiles(
        &grown(world, query.bleed, query.bleed),
        CANONICAL_INDEX_FACTOR,
        1.0,
    );
    query
        .candidates
        .iter()
        .copied()
        .filter(|id| {
            grid.tiles_of(*id).is_some_and(|tiles| {
                tiles.min_col <= range.max_col
                    && tiles.max_col >= range.min_col
                    && tiles.min_row <= range.max_row
                    && tiles.max_row >= range.min_row
            })
        })
        .collect()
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
    /// Spatially admitted resource consumers (text, images, instances), including
    /// neighbors needed by effects. Geometry-only nodes still paint normally.
    pub candidates: HashSet<u32>,
    pub(super) text: EffectiveTextNeeds,
    pub text_candidates: Option<std::sync::Arc<TextCandidates>>,
    roots: Vec<u32>,
    visible_roots: HashSet<u32>,
    walk: Option<EffectiveOccurrenceResourceWalk>,
    pending: Option<PendingNode>,
    pub images: Vec<ImageNeed>,
    pub variants: HashSet<u32>,
    pub uploads_pending: bool,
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

fn ancestors_visible(pool: &impl ShapeSource, id: u32) -> bool {
    let mut current = id;
    for _ in 0..crate::render::paint::MAX_PAINT_DEPTH {
        let Some(shape) = pool.get(current) else {
            return true;
        };
        if !shape.visible {
            return false;
        }
        if shape.parent == ROOT_PARENT {
            return true;
        }
        current = shape.parent;
    }
    false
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
        let moving = direct_translation.then(|| super::translated_subtrees(&state.pool, &state.modifiers))
            .unwrap_or_default();
        needs.candidates = if interest.is_empty() {
            HashSet::new()
        } else {
            let world = range_world(interest, vp.factor());
            let current = needs.query.as_ref().is_some_and(|query| {
                query.covers_region(key.scene, key.grid, key.modifier_mode, key.modifiers, key.factor, world)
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
                    candidates: found.candidates,
                });
            }
            candidates_within(
                &state.grid,
                needs.query.as_ref().expect("queried above"),
                world,
            )
        };
        // Grid filtering uses committed positions; moving sources remain eligible.
        needs.candidates.extend(moving);
        #[cfg(debug_assertions)]
        let visibility_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ResourceVisibility,
        );
        needs.candidates.retain(|id| {
            state.pool.get(*id).is_some_and(|shape| {
                shape.text.is_some()
                    || matches!(shape.kind, Kind::Instance)
                    || shape.instance_variant.is_some()
                    || shape.visible_image_refs().next().is_some()
            }) && ancestors_visible(&state.pool, *id)
        });
        let mut roots: Vec<_> = needs
            .candidates
            .iter()
            .copied()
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
        #[cfg(debug_assertions)]
        drop(visibility_scope);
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
        if direct_translation
            || !same_raster_inputs
            || needs.key.as_ref().is_none_or(|old| old.grid != key.grid)
            || roots != needs.roots
            || visible_roots != needs.visible_roots
        {
            needs.text.restart(
                &state.pool,
                raster_modifiers,
                &mut state.text_override_layout,
                !same_raster_inputs,
            );
            needs.roots = roots;
            needs.visible_roots = visible_roots;
            needs.images.clear();
            needs.variants.clear();
            needs.pending = None;
            needs.walk = Some(EffectiveOccurrenceResourceWalk::for_indexed_roots());
            needs.complete = false;
            needs.failed = false;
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
    for step in 0..super::resource_text::discovery_limit() {
        if step > 0 && step % 32 == 0 && clock.now_ms() >= deadline {
            break;
        }
        if let Some(mut pending) = needs.pending.take() {
            if !pending.images_complete {
                match pending.images.advance(&pending.resources, &state.pool) {
                    Some(image) => {
                        if let Some(image) = image {
                            needs.images.push(ImageNeed {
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
                                if state.pool.get(pending.root).is_some_and(|s| matches!(s.kind, Kind::Instance)) {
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
                continue;
            }
            if let Some(mut cursor) = pending.text.take() {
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
                        continue;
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
            continue;
        }
        let Some(walk) = needs.walk.as_mut() else {
            break;
        };
        match walk.advance_with_modifiers(&state.pool, &needs.roots, Some(raster_modifiers)) {
            Ok(EffectiveOccurrenceResourceStep::Inspected) => {}
            Ok(EffectiveOccurrenceResourceStep::Node(node)) => {
                if let Some(variant) = node.occurrence.variant {
                    needs.variants.insert(variant);
                }
                // Instance appearance is applied to its variant root, not drawn
                // as an additional body on the instance itself.
                if state
                    .pool
                    .get(node.source_id)
                    .is_some_and(|s| matches!(s.kind, Kind::Instance))
                {
                    continue;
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
            }
            Err(_) => {
                needs.failed = true;
                needs.walk = None;
            }
        }
    }
    state.resource_needs = needs;
    if !newly_observed_roots.is_empty() {
        invalidate_resource_roots(state, newly_observed_roots.into_iter().collect());
    }
}

/// Resource readiness/replacement invalidates every previously observed user,
/// including cached users outside the current region. Existing variant ownership
/// propagation remains the authority for nested/shared snapshot invalidation.
pub(super) fn invalidate_resource_users(state: &mut RenderState, asset: u32) {
    // Local and handoff commands may retain a placeholder or a replaced texture.
    // Registration AND actual upload/readiness transitions enter this owner.
    state.invalidate_paint_commands();
    release_text_image_paints(state, asset);

    let mut roots: HashSet<_> = state.pool.authored_image_users(asset).collect();
    roots.extend(state.resource_needs.users.iter()
        .filter_map(|(id, assets)| assets.contains(&asset).then_some(*id)));
    invalidate_resource_roots(state, roots.into_iter().collect());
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
    if roots.is_empty() {
        return;
    }
    state.invalidate_paint_commands();
    let mut variants = HashSet::new();
    for &id in &roots {
        if let Some(variant) = state.pool.get(id).and_then(|s| s.instance_variant) {
            variants.insert(variant);
        }
    }
    let applied = crate::scene::apply_delta_v2::AppliedDelta {
        upserted: roots.clone(),
        dirty_variants: variants.into_iter().collect(),
        ..Default::default()
    };
    let variants = super::delta::stale_variants(state, &applied);
    super::delta::invalidate_variants_and_repaint_instances(state, variants);
    super::tiles::update_subtrees_tiles(state, &roots);
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::{SECTION_BIT_FILLS, SECTION_BIT_IMAGE};
    use crate::render::{InstantClock, Viewport};
    use crate::scene::paint_data::{Fill, ImageRef, Paint};
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Shape};

    #[test]
    fn authored_image_invalidation_follows_asset_changes_even_before_discovery() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(ctx, screen, Viewport {
            surface_w: 256., surface_h: 128., ..Default::default()
        });
        state.pool.upsert(Shape {
            id: 1, parent: ROOT_PARENT, kind: Kind::Image,
            x: 20., y: 20., w: 16., h: 16.,
            image: Some(ImageRef { asset_id: 42, ..Default::default() }),
            ..Default::default()
        });
        super::super::tiles::reindex_grid(&mut state);
        state.grid.take_dirty();
        state.register_asset_rgba(42, vec![255, 0, 0, 255], 1, 1);
        assert!(state.grid.take_dirty().contains(&(0, 0)), "arrival must reach an undiscovered authored consumer");
        prepare_resource_needs(&mut state, &InstantClock::new(), f64::MAX);
        assert_eq!(state.resource_needs.images.len(), 1);
        assert!(state.grid.take_dirty().is_empty(), "learning an existing authored dependency must not repaint its pixels");
    }

    #[test]
    fn camera_crossings_preserve_progress_for_the_same_visible_resources() {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(256, 128).unwrap();
        let mut state = RenderState::new(ctx, screen, Viewport {
            surface_w: 256., surface_h: 128., ..Default::default()
        });
        for id in 1..=64 {
            state.pool.upsert(Shape {
                id, parent: ROOT_PARENT, kind: Kind::Image,
                x: 30., y: 30., w: 10., h: 10.,
                image: Some(ImageRef { asset_id: id, ..Default::default() }),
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
        assert!(state.resource_needs.complete, "camera motion restarted unfinished work");
        assert_eq!(state.resource_needs.images.len(), 64);
        state.set_viewport(10_000., 0., 1., 256., 128., 1.);
        prepare_resource_needs(&mut state, &clock, f64::MAX);
        assert!(state.resource_needs.images.is_empty());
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
}

/// Drain only the current plan's effective text. A single paragraph layout is
/// atomic; check the shared frame deadline after each job, with one progress
/// unit guaranteed like the existing base layout batch.
pub(super) fn layout_resource_text(state: &mut RenderState, clock: &impl Clock, deadline: f64) {
    #[cfg(debug_assertions)]
    let _pass = crate::diagnostics::PassGuard::begin(crate::diagnostics::Pass::Overrides);
    let mut needs = std::mem::take(&mut state.resource_needs);
    let limit = super::resource_text::layout_limit();
    let mut budget = super::text_nodes::TextPreparationBudget { spent: 0, deadline_ms: deadline,
        max_work: limit as u32, min_progress: 1, hard_extra_ms: 0.0 };
    let paints = super::text_overrides::refresh_effective_text_paints(&state.pool, &state.fonts,
        &super::providers::DecodedAssets(&state.assets), &mut state.text_override_layout,
        &mut budget, || clock.now_ms());
    needs.text.paint_pending = !paints.deferred.is_empty();
    let mut arrived = paints.changed;
    while let Some(queued) = needs.text.jobs.front() {
        let key = (queued.node, queued.key);
        if state.text_override_layout.contains_key(&key) {
            needs.text.jobs.pop_front();
            continue;
        }
        if !budget.admit(clock.now_ms()) { break; }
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
