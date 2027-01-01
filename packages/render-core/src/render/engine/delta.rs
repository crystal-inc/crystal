use super::reveal_hold::HeldPixels;
use super::tile_space::clamped_bake_scale;
use super::tiles::{
    reindex_grid, update_subtree_tiles, update_subtrees_tiles, update_subtrees_tiles_and_invalidate,
};
use super::RenderState;
use crate::scene::apply_delta_v2::{apply_delta_v2, AppliedDelta, DeltaError};
use crate::scene::shape::NodeChange;
#[cfg(test)]
use crate::scene::shapes_pool::ROOT_PARENT;
use crate::scene::shapes_pool::{dependent_variant_roots, ShapeSource, ShapesPool};
use crate::tiles::grid::TileGrid;

/// INSTANCE-SNAPSHOT INVALIDATION + INSTANCE REPAINT (C.7 + 8d.3 + #2/#3). A change
/// inside a variant subtree (an edit OR a delete) does TWO things:
///   1. The variant's SHARED snapshot is stale → drop it so the next render
///      pre-pass re-snapshots (TS parity: InstanceRenderer regenerates when the
///      variant, an instance, or any variant descendant is dirty).
///   2. Every on-screen INSTANCE blitting that snapshot must re-rasterize. The
///      instances live ELSEWHERE on the canvas, so the edited subtree's own
///      `update_subtree_tiles` never dirtied their tiles, without this they keep
///      blitting the now-invalidated (or about-to-be-rebaked) snapshot's OLD pixels.
///
/// The owning variant roots come from two sources because a REMOVED node's ancestor
/// chain is already gone from the pool: UPSERTED ids walk up live
/// (`owning_variants_of`), REMOVED ids were captured at OP_REMOVE while the chain
/// was intact (`applied.dirty_variants`). `owning_variants_of` collects only TRUE
/// variant roots (keys an instance references), so this is precise: no ancestor
/// over-collection. The variant snapshots live in the unified `SnapshotPool`.
pub(super) fn invalidate_variants_and_repaint_instances(
    state: &mut RenderState,
    dirty_variants: impl IntoIterator<Item = u32>,
) {
    for variant_id in dirty_variants {
        #[cfg(test)]
        {
            state.variant_invalidation_counts_for_test.0 += 1;
        }
        state.variant_bounds.get_mut().invalidate(variant_id);
        state.snapshot_pool.invalidate_variant(variant_id);
        for instance_id in state.pool.instances_of(variant_id) {
            #[cfg(test)]
            {
                state.variant_invalidation_counts_for_test.1 += 1;
            }
            update_subtree_tiles(state, instance_id);
        }
    }
}

fn changed_variant_roots(
    pool: &crate::scene::shapes_pool::ShapesPool,
    applied: &AppliedDelta,
    retained_root: impl Fn(u32) -> bool,
) -> std::collections::HashSet<u32> {
    // These are already-captured identities, not subtree-walk starting points:
    // walking each one's current ancestors would be quadratic in old depth and
    // would substitute new ownership for the recorded pre-mutation chain.
    let previous_roots = applied
        .previous_ancestors
        .iter()
        .copied()
        .filter(|&id| pool.is_variant_key(id) || retained_root(id));
    dependent_variant_roots(
        pool,
        applied.upserted.iter().copied(),
        applied.dirty_variants.iter().copied().chain(previous_roots),
        &retained_root,
    )
}

/// Resolve dependencies against live graph roots and actual retained caches.
/// Snapshot ownership survives some fact-cache invalidations, so neither cache
/// alone is an authority for which dormant variant pixels still exist.
pub(super) fn stale_variants(
    state: &RenderState,
    applied: &AppliedDelta,
) -> std::collections::HashSet<u32> {
    let snapshots: std::collections::HashSet<u32> =
        state.snapshot_pool.retained_variant_ids().collect();
    let bounds = state.variant_bounds.borrow();
    changed_variant_roots(&state.pool, applied, |id| {
        state.variant_facts.contains_key(&id) || snapshots.contains(&id) || bounds.contains(id)
    })
}

/// Invalidate one dependency closure for facts, snapshots and instance tiles.
/// Compute it before eviction so dormant cached roots participate in the walk.
#[cfg(all(test, target_os = "macos", feature = "metal"))]
pub(super) fn invalidate_stale_variants(state: &mut RenderState, applied: &AppliedDelta) {
    let dirty = stale_variants(state, applied);
    invalidate_changed_variants(state, applied, dirty);
}

fn invalidate_changed_variants(
    state: &mut RenderState,
    applied: &AppliedDelta,
    dirty: std::collections::HashSet<u32>,
) {
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::DeltaVariantInvalidate,
    );
    if !applied.removed.is_empty() {
        // Removed parent chains are gone. Preserve the conservative fact reset.
        state.variant_facts.clear();
    } else {
        for id in &dirty {
            state.variant_facts.remove(id);
        }
    }
    state.variant_refs_dirty = false;
    invalidate_variants_and_repaint_instances(state, dirty);
}

impl RenderState {
    /// Apply a TS delta buffer onto the scene pool, then re-index ONLY the touched
    /// shapes' tiles (plus their descendants: a moved/reparented container shifts
    /// every descendant's WORLD position, and the delta carries only the changed
    /// node; same pattern as the engine-side SpatialIndexSystem). A BULK buffer
    /// rebuilds the grid from scratch. Single-source dirty: the tile grid's
    /// `update`/`remove` is what marks tiles dirty. There is NO second diff pass.
    ///
    /// STATUS-CODE CONTRACT (render-core-audit P0 #19). Returns `0` on success, or
    /// a NEGATIVE `DeltaError::code()` (see that enum's doc comment for the fixed
    /// mapping) when `apply_delta_v2` rejected the buffer. Two failure shapes:
    ///
    /// - **Header-level** (`Magic` / `Version`): the buffer is rejected BEFORE any
    ///   mutation; the pool and grid are untouched.
    /// - **Body-level** (everything else): a non-BULK buffer can fail on record N
    ///   after records 1..N-1 already mutated the pool (`apply_delta_v2` applies
    ///   records as it walks them; it is not transactional). This method does NOT
    ///   re-index the tile grid in that case, so the pool and grid can disagree
    ///   with each other AND with the TS scene. **The only legal next call after a
    ///   negative return is a BULK buffer**. It unconditionally clears + rebuilds
    ///   both the pool and the grid from scratch (see the `applied.bulk` branch
    ///   below), so the caller never needs to reconcile a partial apply
    ///   field-by-field. Callers MUST NOT keep sending non-BULK deltas after a
    ///   negative status.
    ///
    /// On error this also bumps the session-lifetime `metrics::delta_error_count`
    /// and, on the FIRST such error this session, emits a one-shot `eprintln!`
    /// diagnostic (never per-call: a caller retry-looping the same rejected
    /// buffer must not spam the console; see `metrics::bump_delta_error_count`).
    pub fn apply_deltas(&mut self, buf: &[u8]) -> i32 {
        self.apply_deltas_with_change(buf).0
    }

    /// Apply a delta and report whether accepted state actually changed.
    /// Presentation confirmation consumes this richer result; the public status
    /// API above remains byte-for-byte compatible with existing callers.
    pub(crate) fn apply_deltas_with_change(&mut self, buf: &[u8]) -> (i32, bool) {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::DeltaApply,
        );
        // METRICS (8a.1): wall-clock the whole delta apply and accumulate the
        // microseconds into `FrameMetrics.delta_apply_us`. `Instant` is the
        // monotonic wall clock on both native and `wasm32-unknown-emscripten`
        // (the native bench's `Clock` is the same `Instant` source). The inner
        // `apply_scene_edit` carries the real work + its early returns, so the
        // timing brackets every exit path uniformly.
        let start = std::time::Instant::now();
        let result = self.apply_scene_edit(|pool| apply_delta_v2(pool, buf));
        let micros = start.elapsed().as_micros().min(u32::MAX as u128) as u32;
        crate::metrics::record_pending_delta_apply_us(micros);

        match result {
            Ok(changed) => {
                if changed {
                    self.content_epoch = self.content_epoch.wrapping_add(1);
                    self.note_program_visibility_change();
                }
                (0, changed)
            }
            Err(err) => {
                *self.variant_bounds.get_mut() = Default::default();
                self.text_layout.clear();
                self.retained_text_layout.clear();
                // A body-level rejection can occur after earlier records mutated
                // the pool. Keep cache invalidation conservative, but never call
                // the rejected frame identity-eligible.
                self.content_epoch = self.content_epoch.wrapping_add(1);
                self.note_program_visibility_change();
                let code = err.code();
                let occurrence = crate::metrics::bump_delta_error_count();
                if occurrence == 1 {
                    // One-shot: only the FIRST rejected delta this session logs.
                    // `apply_deltas` runs on the hot per-frame path (TS calls it
                    // every time it has pending scene changes), so a caller that
                    // keeps resending the same malformed buffer while it works out
                    // its own recovery must never turn into per-call console spam.
                    eprintln!(
                        "render-core: apply_deltas rejected a delta buffer \
                         (code={code}, variant={}, buf_len={}); the pool may be \
                         partially applied; the only legal recovery is a BULK \
                         re-apply. (This message prints once per session.)",
                        err.name(),
                        buf.len(),
                    );
                }
                (code, false)
            }
        }
    }

    /// Keep the shared asset/font revision domain. The next host always
    /// sends a bulk, even when it opens the very same document.
    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    pub(crate) fn retire_closed_scene(&mut self) -> bool {
        let pins = self.pool.pin_registry();
        if pins.oldest_revision().is_some() {
            return false;
        }
        // Move only plain scene data off-thread. The device and every Skia
        // object stay on this thread. If no worker can start, keep the scene.
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        if std::thread::Builder::new()
            .name("closed-scene".into())
            .spawn(move || drop(rx.recv()))
            .is_err()
        {
            return false;
        }
        self.discard_overlay();
        let grid = std::mem::take(&mut self.grid);
        self.apply_scene_edit(|pool| {
            let previous = std::mem::replace(pool, ShapesPool::with_pin_registry(pins));
            pool.clear();
            let _ = tx.send((previous, grid));
            Ok(AppliedDelta {
                bulk: true,
                ..AppliedDelta::default()
            })
        })
        .expect("empty scene contains no wire records");
        self.content_epoch = self.content_epoch.wrapping_add(1);
        self.note_program_visibility_change();
        true
    }

    fn validate_translation_after_scene_delta(&mut self) {
        // The edit can place the group inside a newly referenced variant or
        // program effect. Its dependent pixels now need live invalidation.
        if self.direct_modifier_paint && !self.can_keep_translation_direct() {
            self.invalidate_pending_modifiers();
        }
    }

    /// Apply one scene edit to the pool and bring every derived owner up to
    /// date. `edit` is the wire decoder; tests may supply an equivalent one.
    fn apply_scene_edit(
        &mut self,
        edit: impl FnOnce(&mut ShapesPool) -> Result<AppliedDelta, DeltaError>,
    ) -> Result<bool, DeltaError> {
        // Only a direct drag can retain its plan across material edits.
        if !self.direct_modifier_paint {
            self.discard_direct_paint();
        }
        self.invalidate_recorded_scene();
        // Resolve old ownership before a removal/reparent. A screen-only drag
        // has no live tile pixels to materialize. The direct painter includes
        // the moving subtrees even if the edit adds a root outside the group.
        if self.can_keep_translation_direct() {
            self.present_translation_directly();
        } else {
            self.invalidate_pending_modifiers();
        }
        // A scene mutation may change which component-property def-ids a variant
        // subtree references, whether one reads the backdrop, or what text it
        // draws, so the cached per-variant facts are stale: the passes that read
        // them rebuild lazily. (A pan/zoom applies no delta, so the cache stays
        // warm across a whole zoom sweep.)
        //
        // This is the BLANKET answer, drop every entry, and it is raised BEFORE
        // the apply on purpose: a body-level failure can leave records 1..N-1
        // already written, including the very edits the cache summarises, and
        // there is no `applied` to say which variants those were. A successful
        // apply replaces it immediately with the precise set
        // (`invalidate_stale_variants`), so the wholesale drop only ever survives
        // a failed delta.
        self.variant_refs_dirty = true;
        let previous_scene = self.pool.scene_revision();
        let previous_effect_epoch = self.program_effect_epoch;
        let previous_instance_count = self.pool.instance_count();
        let applied = {
            #[cfg(debug_assertions)]
            let _scope = crate::diagnostics::functions::Scope::enter(
                crate::diagnostics::functions::Function::DeltaModel,
            );
            match edit(&mut self.pool) {
                Ok(applied) => applied,
                Err(error) => {
                    // A body-level failure can leave earlier records written
                    // with no list of which; re-read the program usages whole.
                    self.discard_direct_paint();
                    self.program_users.rebuild(&self.pool);
                    // Which nodes were written is unknown, so no state can be
                    // trusted to belong to the node now under its id.
                    self.programs.clear_states();
                    return Err(error);
                }
            }
        };

        if applied.bulk {
            // A new id space: no retained traversal or body describes it.
            self.discard_direct_paint();
            self.scene_presentation.clear();
            self.reveal_hold.release();
            self.staged_text.clear();
            // A bulk starts a new node namespace. No prior height or linked
            // world placement may be adopted by a reused numeric node ID.
            let old = std::mem::take(&mut self.chrome.frame_growth);
            if !old.tracks.is_empty() || !old.placements.is_empty() {
                self.chrome
                    .scene_reveals
                    .retain(|row| !old.tracks.iter().any(|t| t.id == row.id));
                self.chrome
                    .animations
                    .retain(|i| !old.placements.contains_key(&i.id));
                self.animation_instances_pending = true;
            }
            // Nor may a followed node's number: follow resumes once the sender
            // names the node in the new id space.
            for instance in &mut self.chrome.animations {
                if instance.follow_node.take().is_some() {
                    self.animation_instances_pending = true;
                }
            }
            self.animation_player.discard_frame_growth(&old);
            self.growth_inputs_pending = false;
            self.scene_reveal_region.clear();
            self.resource_needs = Default::default();
            // Full reset: new id space, new scene; rebuild the grid wholesale
            // and drop any Partial continuation (it was scheduled against the
            // previous scene's dirty set).
            *self.variant_bounds.get_mut() = Default::default();
            // A BULK starts a new id space. Resetting resource_needs also
            // drops the consumers used to prune old override layouts.
            self.text_layout.clear();
            self.retained_text_layout.clear();
            self.text_override_layout.clear();
            // A new id space: every cached fact describes a subtree that no
            // longer exists under that id.
            self.variant_facts.clear();
            self.grid = TileGrid::new();
            self.tracked_ids.clear();
            self.pending = None;
            // 8d.1/8d.3: a BULK is a new id space → every baked snapshot (effect
            // leaves AND variant snapshots) is stale. Clear the whole unified pool.
            self.snapshot_pool.clear();
            // A BULK is a NEW scene (page switch / document load): the old scene's
            // BAKED TILES can never be valid for it. Keeping them GHOSTS the previous
            // page, at the same zoom + dpr the old tiles share the current bake factor,
            // so the factor-only ghost-prune can't drop them and `blit_visible` composes
            // them under/over the new page (worst case: switching to an EMPTY page shows
            // the whole previous one). Drop the texture pool + its companion factor /
            // content-version maps (the cached-tile drop on a scene rebuild);
            // the grid is rebuilt below, so the new page bakes fresh from blank.
            self.textures.clear();
            self.bake_factors.clear();
            self.fast_baked_tiles.clear();
            self.tile_content_versions.clear();
            self.content_hash_cache.clear();
            // Drop any retained previous-generation snapshots too. They belong to the
            // OLD page; keeping them would let the settle under-layer ghost the previous
            // scene until the coverage-drain caught up.
            self.retained_prev.clear();
            // A BULK rebuilds the whole grid NOW at the live scale, so anchor the
            // bake space to it (set BEFORE reindex_grid → update_subtree_tiles reads
            // it) and sync the debounce state so the settle reindex doesn't redo it.
            // B3: clamp so a tile never covers > MAX_TILE_WORLD_SPAN world units
            // (bounds the per-tile candidate set at extreme zoom-out; inert at
            // working zoom). The blit re-projects to the live scale.
            self.bake_scale = clamped_bake_scale(self.viewport.scale, self.viewport.dpr);
            // Placement can arrive on either side of BULK. A previous page's
            // last scale is not a motion sample for this new scene.
            self.last_render_scale = None;
            self.zoom_motion.end();
            self.zoom_speed = Default::default();
            self.travel_speed = Default::default();
            self.zoom_settled = true;
            self.drawn_scale = None;
            self.scale_motion.end();
            self.scale_rests = true;
            // The usage index and the stamped bleeds first: the grid indexes
            // each node by a reach that includes its program effects' bleed.
            self.program_users.rebuild(&self.pool);
            self.program_effect_frame_bakes.clear();
            self.program_effect_stamps.clear();
            self.program_effect_extents.clear();
            let users: Vec<u32> = self.program_users.nodes().map(|(id, _)| id).collect();
            for id in users {
                super::program_effects::stamp_program_bleed(self, id);
            }
            self.validate_translation_after_scene_delta();
            reindex_grid(self);
            self.baked_step = self.zoom_step;
            // A new id space: no program state belongs to a node of it.
            self.programs.clear_states();
            return Ok(true);
        }

        // Reclaim stale paragraphs before tile extents read the new scene,
        // including offscreen entries. Position-only changes keep their valid
        // local layout; deletion must never revive text under a reused id.
        {
            #[cfg(debug_assertions)]
            let _scope = crate::diagnostics::functions::Scope::enter(
                crate::diagnostics::functions::Function::DeltaTextInvalidate,
            );
            for &id in applied.upserted.iter().chain(&applied.removed) {
                self.evict_stale_text_layout(id);
            }
        }

        // Incremental: O(touched subtrees), not O(scene). A root-level REORDER
        // (parent 0) is bounded too: the REORDER apply reports only the moved
        // ids (9b.2), so even a full-list root reorder re-tiles O(moved).
        {
            #[cfg(debug_assertions)]
            let _scope = crate::diagnostics::functions::Scope::enter(
                crate::diagnostics::functions::Function::DeltaGridRemove,
            );
            for id in &applied.removed {
                self.grid.remove(*id);
                self.tracked_ids.remove(id);
            }
        }
        // Program state follows the usage index: a removed node, or one that
        // no longer paints with a program, releases its state, so a later
        // node under the same id never inherits it.
        for &id in &applied.removed {
            self.program_users.remove_node(id);
            self.programs.drop_node_state(id);
            super::program_effects::forget_host(self, id);
        }
        for &id in &applied.upserted {
            super::program_effects::stamp_program_bleed(self, id);
            let was_effect_host = self.program_users.is_effect_host(id);
            if let Some(shape) = self.pool.get(id) {
                self.program_users.index_node(shape);
            }
            if was_effect_host && !self.program_users.is_effect_host(id) {
                super::program_effects::forget_host(self, id);
            }
            self.programs
                .retain_node_states(id, self.program_users.programs_of(id));
        }
        let dirty_variants = stale_variants(self, &applied);
        // Instance edits can change which owner supplied overrides or which
        // variant a nested swap draws. Leave those to the full revision reset.
        if applied.removed.is_empty()
            && self.pool.instance_count() == previous_instance_count
            && applied.upserted.iter().all(|&id| {
                self.pool.get(id).is_none_or(|s| {
                    s.instance_variant.is_none()
                        && s.instance_overrides.is_none()
                        && s.component_props.is_none()
                })
            })
        {
            self.variant_bounds.get_mut().advance_scene(
                previous_scene,
                &self.pool,
                &dirty_variants,
            );
        }
        self.validate_translation_after_scene_delta();
        // Snapshot the screen before the revealed tiles start re-baking in place;
        // hold it only once the projection shows the reveal reaches the screen.
        let revealed = revealed_roots(&self.pool, &applied);
        let screen = (!revealed.is_empty()).then(|| self.screen_for_reveal());
        // One paint projection supplies both canonical membership and
        // invalidation at every cached bake factor. Reusing bounds here avoids
        // repeating the hierarchy and text/effect extent derivation.
        // A wrapper toggle also changes pixels beyond the touched variant's
        // bounds. Include the set in the same projection as the scene edits.
        let projection_roots = if applied.rewrapped_component_sets.is_empty() {
            std::borrow::Cow::Borrowed(applied.upserted.as_slice())
        } else {
            std::borrow::Cow::Owned(
                applied
                    .upserted
                    .iter()
                    .chain(&applied.rewrapped_component_sets)
                    .copied()
                    .collect(),
            )
        };
        update_subtrees_tiles_and_invalidate(self, &projection_roots);
        if let Some(screen) = screen {
            let reached = self.reveal_tiles(&revealed, &screen);
            if !reached.is_empty() {
                let tiles: Vec<_> = screen
                    .tiles
                    .into_iter()
                    .filter(|(tile, _)| reached.contains(tile))
                    .map(|(tile, shown)| {
                        let held = match shown {
                            ShownPixels::Held(held) => held,
                            ShownPixels::Older(sources) => self
                                .compose_stand_in(&sources)
                                .map_or(HeldPixels::Empty, HeldPixels::StandIn),
                        };
                        (tile, held)
                    })
                    .collect();
                self.reveal_hold.hold(screen.factor, tiles);
            }
        }
        // A node that moved out of, or was removed from, under a program
        // effect changed that effect's input: re-project the effect's node.
        let left_hosts: Vec<u32> = applied
            .previous_ancestors
            .iter()
            .chain(&applied.removed_ancestors)
            .copied()
            .filter(|&id| self.program_users.is_effect_host(id))
            .collect::<std::collections::BTreeSet<u32>>()
            .into_iter()
            .collect();
        if !left_hosts.is_empty() {
            update_subtrees_tiles_and_invalidate(self, &left_hosts);
        }
        // C.7 + #2/#3: a change inside a variant subtree drops the variant's shared
        // snapshot AND re-rasterizes every on-screen instance that blits it (the
        // instances sit elsewhere on the canvas: the edited subtree's own tile-dirty
        // above never reaches them). TS parity with InstanceRenderer's per-variant
        // regeneration, extended to the instance tiles the snapshot-only path missed.
        let local_material = dirty_variants.is_empty();
        invalidate_changed_variants(self, &applied, dirty_variants);
        // REORDER changes paint order only (membership + geometry untouched), so
        // the MOVED children's tiles must re-rasterize to show the new z-order.
        // `apply_delta_v2` already diffed old vs new order and handed us exactly
        // the ids whose index shifted (9b.2), so we re-derive only those subtrees:
        // `grid.update` dirties even on an unchanged range, which is precisely
        // what a paint-order-only change needs. A full-list root REORDER that
        // bumps ONE node now re-tiles O(moved), not O(roots): the old branch
        // walked EVERY root for `parent == 0`, the 67ms blocker the gate surfaced.
        update_subtrees_tiles(self, &applied.reordered_moved);
        // NOTE: incremental ranges are derived at the LIVE viewport scale. If a
        // delta lands MID-ZOOM (grid baked at a stale band) the touched entries
        // mix spaces until the settle re-tile bumps `bake_scale` to the live band:
        // the same accepted mid-sweep caveat as the stale-scale blit (see `render`).
        // Whole-subtree outputs (variants, program effects) drop everything.
        // Otherwise keep the traversal when provably unaffected, else the next
        // frame rebuilds it from its key while reusing the recorded bodies.
        if let Some(plan) = &mut self.direct_paint_plan {
            if !(self.direct_modifier_paint
                && local_material
                && previous_effect_epoch == self.program_effect_epoch)
            {
                self.direct_paint_plan = None;
            } else if edit_keeps_paint_traversal(&self.pool, &applied) {
                plan.keep_across_edit(
                    previous_scene,
                    &self.pool,
                    &self.grid,
                    applied.changes.keys().copied(),
                );
            }
        }
        self.resource_needs.note_scene_edit(
            &self.pool,
            previous_scene,
            &applied,
            self.direct_modifier_paint,
        );
        Ok(!applied.upserted.is_empty()
            || !applied.removed.is_empty()
            || !applied.reordered_moved.is_empty())
    }
}

/// The nodes this edit made visible: own `visible` flag turned on and nothing
/// above them hides them. A node inserted visible is no reveal.
#[cfg(feature = "blood")]
fn revealed_roots(pool: &ShapesPool, applied: &AppliedDelta) -> Vec<u32> {
    let mut changed: Vec<u32> = applied
        .changes
        .iter()
        .filter_map(|(&id, &change)| change.contains(NodeChange::VISIBILITY).then_some(id))
        .collect();
    pool.keep_shown(&mut changed);
    changed
}

#[cfg(not(feature = "blood"))]
fn revealed_roots(pool: &ShapesPool, applied: &AppliedDelta) -> Vec<u32> {
    applied
        .changes
        .iter()
        .filter(|(&id, &change)| {
            change.contains(NodeChange::VISIBILITY)
                && pool.get(id).is_some_and(|shape| shape.visible)
                && super::frame::shown_with_ancestors(pool, id)
        })
        .map(|(&id, _)| id)
        .collect()
}

/// The tiles on screen at one bake factor, with the pixels they show now.
struct ScreenSnapshot {
    factor: f32,
    range: crate::tiles::grid::TileRange,
    tiles: Vec<(crate::tiles::grid::Tile, ShownPixels)>,
}

/// What a tile on screen shows: held as is, or older tiles composed into a
/// stand-in only once the reveal is known to reach it.
enum ShownPixels {
    Held(HeldPixels),
    Older(Vec<(skia_safe::Rect, Option<skia_safe::Image>)>),
}

impl RenderState {
    /// The pixels every tile on screen shows now (`reveal_hold`): a tile baked
    /// at the current factor its texture, one still drawn from older factors
    /// (a zoom settle) those older tiles, and an empty one nothing. Snapshots
    /// are copy-on-write: only a tile that re-bakes before release pays for a
    /// second texture.
    fn screen_for_reveal(&mut self) -> ScreenSnapshot {
        let vp = self.bake_viewport();
        let factor = vp.factor();
        let (visible, _) = super::tile_space::visible_interest_rects(&vp);
        let older: Vec<f32> = self
            .bake_factors
            .values()
            .fold(Vec::new(), |mut factors, &bf| {
                if bf != factor && !factors.contains(&bf) {
                    factors.push(bf);
                }
                factors
            });
        let tiles = visible
            .tiles()
            .map(|tile| {
                let current = self.bake_factors.get(&tile) == Some(&factor);
                let shown = if current {
                    ShownPixels::Held(
                        self.textures
                            .get_mut(tile)
                            .map_or(HeldPixels::Empty, |surface| {
                                HeldPixels::Tile(surface.image_snapshot())
                            }),
                    )
                } else {
                    ShownPixels::Older(self.older_tiles_under(tile, factor, &older))
                };
                (tile, shown)
            })
            .collect();
        ScreenSnapshot {
            factor,
            range: visible,
            tiles,
        }
    }

    /// What `blit_visible` draws over `tile` at `factor` from older bake
    /// factors (live textures, then retained generations), one source per
    /// region in the tile's own space, newest first.
    fn older_tiles_under(
        &mut self,
        tile: crate::tiles::grid::Tile,
        factor: f32,
        older: &[f32],
    ) -> Vec<(skia_safe::Rect, Option<skia_safe::Image>)> {
        use crate::tiles::grid::{tile_baked_world_rect, world_to_tiles};
        let world = tile_baked_world_rect(tile, factor);
        let local = |source: crate::tiles::grid::Tile, source_factor: f32| {
            let rect = tile_baked_world_rect(source, source_factor);
            skia_safe::Rect::from_xywh(
                (rect.x - world.x) * factor,
                (rect.y - world.y) * factor,
                rect.w * factor,
                rect.h * factor,
            )
        };
        // Newest first: live textures, then retained generations newest to oldest.
        let mut sources: Vec<(skia_safe::Rect, Option<skia_safe::Image>)> = Vec::new();
        for &source_factor in older {
            for source in world_to_tiles(&world, source_factor, 1.0).tiles() {
                if self.bake_factors.get(&source) == Some(&source_factor) {
                    let image = self
                        .textures
                        .get_mut(source)
                        .map(|surface| surface.image_snapshot());
                    sources.push((local(source, source_factor), image));
                }
            }
        }
        for generation in self.retained_prev.generations().iter().rev() {
            for source in world_to_tiles(&world, generation.factor, 1.0).tiles() {
                if let Some(image) = generation.tiles.get(&source) {
                    sources.push((local(source, generation.factor), image.clone()));
                }
            }
        }
        sources
    }

    /// `sources` stretched into one image at the tile's own resolution; `None`
    /// when none reaches it.
    fn compose_stand_in(
        &mut self,
        sources: &[(skia_safe::Rect, Option<skia_safe::Image>)],
    ) -> Option<skia_safe::Image> {
        if !sources.iter().any(|(_, image)| image.is_some()) {
            return None;
        }
        let size = crate::tiles::grid::TILE_SIZE as i32;
        let mut surface = super::alloc_render_target(&mut self.ctx, size, size)?;
        let canvas = surface.canvas();
        canvas.clear(skia_safe::Color::TRANSPARENT);
        let sampling = skia_safe::SamplingOptions::from(skia_safe::FilterMode::Linear);
        for (index, (dest, image)) in sources.iter().enumerate() {
            let Some(image) = image else { continue };
            canvas.save();
            for (newer, _) in &sources[..index] {
                canvas.clip_rect(newer, skia_safe::ClipOp::Difference, false);
            }
            canvas.draw_image_rect_with_sampling_options(
                image,
                None,
                dest,
                sampling,
                &skia_safe::Paint::default(),
            );
            canvas.restore();
        }
        Some(surface.image_snapshot())
    }

    /// The screen tiles the indexed paint of the subtrees under `roots`
    /// reaches; a reveal off screen has nothing to hold.
    fn reveal_tiles(
        &self,
        roots: &[u32],
        screen: &ScreenSnapshot,
    ) -> std::collections::HashSet<crate::tiles::grid::Tile> {
        reached_screen_tiles(
            roots,
            screen.range,
            screen.factor,
            |id| self.grid.tiles_of(id),
            |id| self.pool.children_of(id),
        )
    }
}

/// The tiles of `screen` that the indexed ranges of the subtrees under
/// `roots` reach at `factor`. Stops once every screen tile is reached.
fn reached_screen_tiles<'a>(
    roots: &[u32],
    screen: crate::tiles::grid::TileRange,
    factor: f32,
    tiles_of: impl Fn(u32) -> Option<crate::tiles::grid::TileRange>,
    children_of: impl Fn(u32) -> &'a [u32],
) -> std::collections::HashSet<crate::tiles::grid::Tile> {
    use super::resource_needs::range_world;
    use crate::tiles::grid::{world_to_tiles, CANONICAL_INDEX_FACTOR};
    let whole = screen.tiles().count();
    let mut reached = std::collections::HashSet::new();
    let mut stack = roots.to_vec();
    while let Some(id) = stack.pop() {
        if let Some(range) = tiles_of(id) {
            let world = range_world(range, CANONICAL_INDEX_FACTOR);
            let tiles = world_to_tiles(&world, factor, 1.0).intersection(&screen);
            reached.extend(tiles.tiles());
            if reached.len() == whole {
                break;
            }
        }
        stack.extend_from_slice(children_of(id));
    }
    reached
}

#[cfg(test)]
impl RenderState {
    /// Upsert existing, non-reparented shapes as one delta would, for edits
    /// the test wire builders cannot express (strokes, text, effects).
    pub(super) fn apply_shapes_for_test(&mut self, shapes: Vec<crate::scene::shape::Shape>) {
        let applied = self.apply_scene_edit(|pool| {
            let mut applied = AppliedDelta::default();
            for shape in shapes {
                let old = pool.get(shape.id).expect("an existing shape");
                assert_eq!(old.parent, shape.parent, "reparenting needs the decoder");
                if *old != shape {
                    applied.upserted.push(shape.id);
                    let id = shape.id;
                    let change = pool.replace_shape(shape);
                    applied.note(id, change);
                }
            }
            Ok(applied)
        });
        assert!(applied.is_ok());
        self.content_epoch = self.content_epoch.wrapping_add(1);
        self.note_program_visibility_change();
    }
}

#[cfg(test)]
impl RenderState {
    /// Insert, update and remove shapes as one decoded delta would: one scene
    /// edit, reparenting included. Removal cascades to descendants.
    pub(super) fn apply_edit_for_test(
        &mut self,
        upserts: Vec<crate::scene::shape::Shape>,
        removes: &[u32],
    ) {
        // The old ancestor chain, captured as the decoder does before an edit
        // tears it down.
        fn chain(pool: &ShapesPool, mut current: Option<u32>, into: &mut Vec<u32>) {
            while let Some(ancestor) = current.filter(|&a| a != ROOT_PARENT) {
                into.push(ancestor);
                current = pool.get(ancestor).map(|shape| shape.parent);
            }
        }
        let applied = self.apply_scene_edit(|pool| {
            let mut applied = AppliedDelta::default();
            let mut membership = crate::scene::component_set::VariantMembershipChanges::default();
            for shape in upserts {
                if pool.get(shape.id) != Some(&shape) {
                    membership.record(pool, pool.get(shape.id), Some(&shape));
                    let old_parent = pool.get(shape.id).map(|old| old.parent);
                    if old_parent.is_some_and(|parent| parent != shape.parent) {
                        chain(pool, old_parent, &mut applied.previous_ancestors);
                    }
                    applied.upserted.push(shape.id);
                    let id = shape.id;
                    let change = pool.replace_shape(shape);
                    applied.note(id, change);
                }
            }
            for &id in removes {
                membership.record(pool, pool.get(id), None);
                chain(
                    pool,
                    pool.get(id).map(|shape| shape.parent),
                    &mut applied.removed_ancestors,
                );
                let removed = pool.remove(id);
                for &gone in &removed {
                    applied.note(gone, NodeChange::HIERARCHY);
                }
                applied.removed.extend(removed);
            }
            applied.rewrapped_component_sets = membership.changed_wrappers(pool);
            Ok(applied)
        });
        assert!(applied.is_ok());
        self.content_epoch = self.content_epoch.wrapping_add(1);
        self.note_program_visibility_change();
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct EditFacts {
    changes: u8,
    live_effect_free: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_edit_keeps_paint_traversal(
        edits: *const EditFacts,
        len: usize,
        allowed: u8,
        placement: u8,
        has_effects: bool,
    ) -> bool;
}

#[cfg(feature = "blood")]
fn edit_keeps_paint_traversal(pool: &ShapesPool, applied: &AppliedDelta) -> bool {
    let edits: Vec<EditFacts> = applied
        .changes
        .iter()
        .map(|(&id, &change)| EditFacts {
            changes: change.bits(),
            live_effect_free: pool.get(id).is_some_and(|shape| shape.effects.is_empty()),
        })
        .collect();
    let allowed = NodeChange::BODY | NodeChange::SCOPE | NodeChange::PLACEMENT;
    // SAFETY: edits is an initialized C-layout slice borrowed through the call.
    crate::blood::checked(|| unsafe {
        crystal_scene_edit_keeps_paint_traversal(
            edits.as_ptr(),
            edits.len(),
            allowed.bits(),
            NodeChange::PLACEMENT.bits(),
            pool.effect_node_count() > 0,
        )
    })
}

/// Whether a plan's relevant set and bleed bucket survive this edit, given no
/// tile membership changed: body, scope and placement edits only, and none
/// that can move the bleed bucket (a node with effects, a move under effects).
#[cfg(not(feature = "blood"))]
fn edit_keeps_paint_traversal(pool: &ShapesPool, applied: &AppliedDelta) -> bool {
    let kept = NodeChange::BODY | NodeChange::SCOPE | NodeChange::PLACEMENT;
    let effects = pool.effect_node_count() > 0;
    applied.changes.iter().all(|(&id, &change)| {
        kept.contains(change)
            && !(effects && change.contains(NodeChange::PLACEMENT))
            && pool.get(id).is_some_and(|shape| shape.effects.is_empty())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ShapesPool;

    #[test]
    fn reached_screen_tiles_stops_once_the_whole_screen_is_reached() {
        use crate::tiles::grid::{TileRange, CANONICAL_INDEX_FACTOR};
        let screen = TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 3,
            max_row: 1,
        };
        let whole = TileRange {
            min_col: -2,
            min_row: -2,
            max_col: 10,
            max_row: 10,
        };
        let children: Vec<u32> = (2..1002).collect();
        let visited = std::cell::Cell::new(0);
        let reached = reached_screen_tiles(
            &[1],
            screen,
            CANONICAL_INDEX_FACTOR,
            |_| {
                visited.set(visited.get() + 1);
                Some(whole)
            },
            |id| if id == 1 { &children } else { &[] },
        );
        assert_eq!(reached.len(), 8);
        assert_eq!(visited.get(), 1, "a covered screen ends the walk");
    }

    fn node(id: u32, parent: u32) -> Shape {
        Shape {
            id,
            parent,
            kind: Kind::Frame,
            w: 60.0,
            h: 60.0,
            ..Shape::default()
        }
    }

    fn instance(id: u32, parent: u32, variant: u32) -> Shape {
        let mut s = node(id, parent);
        s.kind = Kind::Instance;
        s.instance_variant = Some(variant);
        s
    }

    fn upserted(ids: &[u32]) -> AppliedDelta {
        AppliedDelta {
            upserted: ids.to_vec(),
            ..AppliedDelta::default()
        }
    }

    /// Outer variant 10 contains an instance of inner variant 20; both are
    /// referenced by top-level instances, which is what makes them variant keys.
    fn nested_component_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();
        pool.upsert(node(10, 0));
        pool.upsert(instance(11, 10, 20)); // the nested usage
        pool.upsert(node(20, 0));
        pool.upsert(node(21, 20)); // the inner variant's own content
        pool.upsert(instance(30, 0, 10));
        pool.upsert(instance(31, 0, 20));
        pool
    }

    #[test]
    fn editing_a_nested_component_makes_the_outer_one_stale() {
        // The outer variant draws the inner one, so its result depends on content
        // the ancestor walk alone never reaches: the inner variant is not an
        // ancestor of the outer, it is used by it.
        let pool = nested_component_scene();

        let stale = changed_variant_roots(&pool, &upserted(&[21]), |_| false);

        assert!(stale.contains(&20), "the edited variant itself");
        assert!(
            stale.contains(&10),
            "and the component that draws it, or its instances keep the old picture",
        );
    }

    #[test]
    fn editing_the_outer_component_leaves_the_inner_one_alone() {
        // Staleness flows one way, from what is drawn to whoever draws it. An
        // over-eager set would repaint every component in the file on any edit.
        let mut pool = nested_component_scene();
        pool.upsert(node(12, 10)); // more content in the OUTER variant

        let stale = changed_variant_roots(&pool, &upserted(&[12]), |_| false);

        assert!(stale.contains(&10));
        assert!(!stale.contains(&20), "the inner component did not change");
    }

    #[test]
    fn a_nesting_cycle_terminates() {
        // Two components each using the other. The worklist admits each variant
        // once, so the closure ends rather than chasing the loop.
        let mut pool = ShapesPool::new();
        pool.upsert(node(10, 0));
        pool.upsert(instance(11, 10, 20));
        pool.upsert(node(20, 0));
        pool.upsert(instance(21, 20, 10));
        pool.upsert(instance(30, 0, 10));
        pool.upsert(instance(31, 0, 20));

        let stale = changed_variant_roots(&pool, &upserted(&[11]), |_| false);

        assert!(stale.contains(&10) && stale.contains(&20));
    }
    #[test]
    fn reparented_ancestor_identities_require_only_linear_membership_work() {
        let mut pool = ShapesPool::new();
        for id in 1..=512 {
            pool.upsert(node(id, id - 1));
        }
        pool.upsert(instance(1000, 0, 1));
        pool.upsert(node(2000, 0));
        pool.upsert(node(513, 2000)); // moved out of the old 512-deep chain
        let applied = AppliedDelta {
            upserted: vec![513],
            previous_ancestors: (1..=512).collect(),
            dirty_variants: vec![1],
            ..Default::default()
        };
        let probes = std::cell::Cell::new(0);
        let roots = changed_variant_roots(&pool, &applied, |id| {
            probes.set(probes.get() + 1);
            id == 2 // dormant but retained subtree summary
        });
        assert_eq!(roots, [1, 2].into_iter().collect());
        assert!(
            probes.get() <= 520,
            "captured ancestors must not each initiate another ancestor walk: {} probes",
            probes.get()
        );
    }
    fn bounded_reference(
        pool: &crate::scene::shapes_pool::ShapesPool,
        changed: impl IntoIterator<Item = u32>,
        known_roots: impl IntoIterator<Item = u32>,
        retained_root: impl Fn(u32) -> bool,
    ) -> std::collections::HashSet<u32> {
        let mut stale: std::collections::HashSet<u32> = known_roots.into_iter().collect();
        let mut pending: Vec<u32> = changed.into_iter().collect();
        for &root in &stale {
            pending.extend(pool.instances_of(root));
        }
        while let Some(id) = pending.pop() {
            let mut current = id;
            for _ in 0..=pool.len() {
                if (pool.is_variant_key(current) || retained_root(current)) && stale.insert(current)
                {
                    pending.extend(pool.instances_of(current));
                }
                let Some(shape) = pool.get(current) else {
                    break;
                };
                if shape.parent == ROOT_PARENT {
                    break;
                }
                current = shape.parent;
            }
        }
        stale
    }

    #[test]
    fn changed_subtrees_share_completed_ancestor_dependencies() {
        let mut pool = ShapesPool::new();
        for id in 1..=500 {
            pool.upsert(node(id, id - 1));
        }
        let probes = std::cell::Cell::new(0);
        let ids: Vec<_> = (1..=500).collect();
        let roots = dependent_variant_roots(&pool, ids, [], |id| {
            probes.set(probes.get() + 1);
            id == 1 || id == 250
        });
        assert_eq!(roots, [1, 250].into_iter().collect());
        assert!(
            probes.get() <= 2 * 500,
            "{} dependency probes",
            probes.get()
        );
    }

    #[test]
    fn completed_dependencies_preserve_the_original_bounded_depth_and_known_roots() {
        let mut pool = ShapesPool::new();
        for id in 1..=10_003 {
            pool.upsert(node(id, id - 1));
        }
        for seeds in [
            vec![10_003],
            vec![10_003, 10_002],
            vec![10_002, 10_003],
            vec![10_003, 1],
        ] {
            assert_eq!(
                dependent_variant_roots(&pool, seeds.iter().copied(), [20_000], |id| id == 1
                    || id == 2),
                bounded_reference(&pool, seeds, [20_000], |id| id == 1 || id == 2)
            );
        }
        let mut pool = ShapesPool::new();
        pool.upsert(node(1, 2));
        pool.upsert(node(2, 1));
        assert_eq!(
            dependent_variant_roots(&pool, [1, 2], [], |id| id == 1),
            bounded_reference(&pool, [1, 2], [], |id| id == 1)
        );
        assert_eq!(
            dependent_variant_roots(&pool, [999], [], |id| id == 999),
            [999].into_iter().collect()
        );
    }

    proptest::proptest! {
        #![proptest_config(proptest::test_runner::Config::with_cases(96))]
        #[test]
        fn shared_dependencies_match_bounded_ancestry_with_reverse_uses(
            inputs in proptest::collection::vec((proptest::prelude::any::<u16>(),proptest::prelude::any::<bool>(),proptest::prelude::any::<bool>(),proptest::prelude::any::<u16>(),proptest::prelude::any::<bool>()),1..100),
            reverse in proptest::prelude::any::<bool>(),
        ) {
            let mut pool = ShapesPool::new();
            let mut retained = std::collections::HashSet::new();
            let mut seeds = Vec::new();
            for (i,&(parent,keep,linked,variant,dirty)) in inputs.iter().enumerate() {
                let id = i as u32 + 1;
                let mut shape = node(id,(parent as usize % (i+1)) as u32);
                // Reverse links are owned independently of Kind::Instance.
                // Malformed-but-admitted linked frames must still participate.
                if linked { shape.instance_variant = Some(variant as u32 % inputs.len() as u32 + 1); }
                pool.upsert(shape);
                if keep { retained.insert(id); }
                if dirty { seeds.push(id); }
            }
            if reverse { seeds.reverse(); }
            seeds.push(1000);retained.insert(1000);
            let expected = bounded_reference(&pool,seeds.iter().copied(),[999],|id|retained.contains(&id));
            proptest::prop_assert_eq!(dependent_variant_roots(&pool,seeds,[999],|id|retained.contains(&id)),expected);
        }
    }
}
