use super::{OverrideTextLayoutCache, RenderState, TextLayoutCache};
use super::tile_space::clamped_bake_scale;
use super::tiles::{invalidate_stale_textures, reindex_grid, update_subtree_tiles};
use crate::scene::apply_delta_v2::{AppliedDelta, DeltaError, apply_delta_v2};
use crate::scene::shapes_pool::{ROOT_PARENT, ShapesPool};
use crate::tiles::grid::TileGrid;

/// INSTANCE-SNAPSHOT INVALIDATION + INSTANCE REPAINT (C.7 + 8d.3 + #2/#3). A change
/// inside a variant subtree (an edit OR a delete) does TWO things:
///   1. The variant's SHARED snapshot is stale → drop it so the next render
///      pre-pass re-snapshots (TS parity: InstanceRenderer regenerates when the
///      variant, an instance, or any variant descendant is dirty).
///   2. Every on-screen INSTANCE blitting that snapshot must re-rasterize. The
///      instances live ELSEWHERE on the canvas, so the edited subtree's own
///      `update_subtree_tiles` never dirtied their tiles — without this they keep
///      blitting the now-invalidated (or about-to-be-rebaked) snapshot's OLD pixels.
///
/// The owning variant roots come from two sources because a REMOVED node's ancestor
/// chain is already gone from the pool: UPSERTED ids walk up live
/// (`owning_variants_of`), REMOVED ids were captured at OP_REMOVE while the chain
/// was intact (`applied.dirty_variants`). `owning_variants_of` collects only TRUE
/// variant roots (keys an instance references), so this is precise — no ancestor
/// over-collection. The variant snapshots live in the unified `SnapshotPool`.
pub(super) fn invalidate_variants_and_repaint_instances(
    state: &mut RenderState,
    dirty_variants: impl IntoIterator<Item = u32>,
) {
    for variant_id in dirty_variants {
        state.snapshot_pool.invalidate_variant(variant_id);
        for instance_id in state.pool.instances_of(variant_id) {
            update_subtree_tiles(state, instance_id);
        }
    }
}

/// Every variant whose drawn result this delta made stale.
///
/// `owning_variants_of` walks PARENTS, which finds the variant an edited node
/// lives in. That is not the whole answer once components nest: a variant that
/// contains an INSTANCE of another variant draws that other variant's content
/// too. The inner variant is nowhere in the outer's ancestor chain — it is used
/// BY it, not contained in it — so an edit to the inner one left the outer's
/// instances alone: change an icon component and the button that uses it keeps
/// showing the old icon.
///
/// So the parent walk is closed over the nesting graph — instances of a stale
/// variant make THEIR owning variants stale, transitively. The worklist admits
/// each variant once, so a cycle of components using each other terminates.
pub(super) fn stale_variants(
    pool: &crate::scene::shapes_pool::ShapesPool,
    applied: &AppliedDelta,
) -> std::collections::HashSet<u32> {
    let mut stale: std::collections::HashSet<u32> =
        applied.dirty_variants.iter().copied().collect();
    for &id in &applied.upserted {
        stale.extend(pool.owning_variants_of(id));
    }

    let mut worklist: Vec<u32> = stale.iter().copied().collect();
    while let Some(variant) = worklist.pop() {
        for instance in pool.instances_of(variant) {
            for owner in pool.owning_variants_of(instance) {
                if stale.insert(owner) {
                    worklist.push(owner);
                }
            }
        }
    }
    stale
}

/// Everything one delta makes stale about the variants it touched: their cached
/// subtree facts, their baked snapshots, and the tiles their instances sit in.
///
/// One staleness set, computed once. The facts (which props a variant subtree
/// references, whether it reads the backdrop, which text it draws) are a summary
/// of the same subtree the snapshot bakes, so anything that invalidates one
/// invalidates the other — and dropping only the touched entries is what keeps a
/// live edit from re-walking every component in the file on every frame.
pub(super) fn invalidate_stale_variants(state: &mut RenderState, applied: &AppliedDelta) {
    evict_stale_variant_facts(state, applied);
    // O(1) short-circuit: no instances in the scene → nothing DRAWS a variant, so
    // no snapshot and no instance tiles are at stake. The facts above are, which
    // is why they are dropped first: a component gets edited precisely while
    // nothing uses it.
    if state.pool.instance_count() == 0 {
        return;
    }
    let dirty_variants = stale_variants(&state.pool, applied);
    invalidate_variants_and_repaint_instances(state, dirty_variants);
}

/// Drop the cached subtree facts this delta made stale.
///
/// NOT the same question as which snapshots to invalidate, and it took a bug to
/// see why. A snapshot belongs to a variant something is an INSTANCE of, so
/// `stale_variants` walks instance links to find it. The facts are a summary of
/// a SUBTREE, and a subtree can be edited while nothing is an instance of it —
/// delete the last instance of a component, give it a label, drag a fresh
/// instance out, and the instance-link walk names nothing at either step. The
/// summary then still describes the component as it was: its label never
/// measured, a backdrop effect it gained never noticed, a property it now binds
/// missing from the cache key, so every new instance hashes to the shared bake
/// and none of them gets its own values.
///
/// So an UPSERT drops every cached ancestor of the touched node — which is
/// exactly "a summary whose subtree changed" — and a REMOVE falls back to the
/// blanket drop, because the parent chain that would attribute it is already
/// gone by the time we are called. Removals are rare next to the per-frame edits
/// this cache exists for, so the fallback costs nothing that matters.
fn evict_stale_variant_facts(state: &mut RenderState, applied: &AppliedDelta) {
    if applied.bulk {
        return; // the bulk branch clears the whole map — a new id space
    }
    if !applied.removed.is_empty() {
        state.variant_facts.clear();
        state.variant_refs_dirty = false;
        return;
    }
    const MAX_HOPS: usize = 10_000;
    for &id in &applied.upserted {
        let mut current = id;
        let mut hops = 0usize;
        loop {
            state.variant_facts.remove(&current);
            let Some(shape) = state.pool.get(current) else { break };
            if shape.parent == ROOT_PARENT || hops >= MAX_HOPS {
                break;
            }
            current = shape.parent;
            hops += 1;
        }
    }
    // The precise answer replaces the blanket one the apply raised in case it
    // failed part-way; see `apply_deltas_inner`.
    state.variant_refs_dirty = false;
}

/// Keep canonical layout readbacks revision-aligned after wire-level text
/// UPSERTs that decoded to the exact `Shape` already retained by render-core.
/// Full shape equality proves the cached geometry remains valid, so only its
/// revision stamp changes. An id that was really upserted or removed anywhere
/// in the same buffer is deliberately excluded: its old cache may describe a
/// different intermediate payload and must follow the normal invalidation and
/// layout path instead.
fn retag_revision_only_text_layouts(
    pool: &ShapesPool,
    applied: &AppliedDelta,
    base: &mut TextLayoutCache,
    occurrences: &mut OverrideTextLayoutCache,
) {
    if applied.revision_only_text_upserted.is_empty() {
        return;
    }
    let invalidated: std::collections::HashSet<u32> = applied
        .upserted
        .iter()
        .chain(&applied.removed)
        .copied()
        .collect();
    let mut counts = std::collections::HashMap::<u32, u64>::new();
    for &id in &applied.revision_only_text_upserted {
        *counts.entry(id).or_default() += 1;
    }
    let eligible: std::collections::HashMap<u32, (u64, u64)> = counts
        .into_iter()
        .filter_map(|(id, count)| {
            if invalidated.contains(&id) {
                return None;
            }
            let final_version = pool.version_of(id);
            let previous_version = final_version.checked_sub(count)?;
            Some((id, (previous_version, final_version)))
        })
        .collect();

    for (&id, &(previous_version, final_version)) in &eligible {
        if let Some(cached) = base.get_mut(&id) {
            if cached.version == previous_version {
                cached.version = final_version;
            }
        }
    }
    for ((source_id, _), cached) in occurrences.iter_mut() {
        if let Some(&(previous_version, final_version)) = eligible.get(source_id) {
            if cached.version == previous_version {
                cached.version = final_version;
            }
        }
    }
}

impl RenderState {
    /// Apply a TS delta buffer onto the scene pool, then re-index ONLY the touched
    /// shapes' tiles (plus their descendants — a moved/reparented container shifts
    /// every descendant's WORLD position, and the delta carries only the changed
    /// node; same pattern as the engine-side SpatialIndexSystem). A BULK buffer
    /// rebuilds the grid from scratch. Single-source dirty: the tile grid's
    /// `update`/`remove` is what marks tiles dirty — there is NO second diff pass.
    ///
    /// STATUS-CODE CONTRACT (render-core-audit P0 #19). Returns `0` on success, or
    /// a NEGATIVE `DeltaError::code()` (see that enum's doc comment for the fixed
    /// mapping) when `apply_delta_v2` rejected the buffer. Two failure shapes:
    ///
    /// - **Header-level** (`Magic` / `Version`) — the buffer is rejected BEFORE any
    ///   mutation; the pool and grid are untouched.
    /// - **Body-level** (everything else) — a non-BULK buffer can fail on record N
    ///   after records 1..N-1 already mutated the pool (`apply_delta_v2` applies
    ///   records as it walks them; it is not transactional). This method does NOT
    ///   re-index the tile grid in that case, so the pool and grid can disagree
    ///   with each other AND with the TS scene. **The only legal next call after a
    ///   negative return is a BULK buffer** — it unconditionally clears + rebuilds
    ///   both the pool and the grid from scratch (see the `applied.bulk` branch
    ///   below), so the caller never needs to reconcile a partial apply
    ///   field-by-field. Callers MUST NOT keep sending non-BULK deltas after a
    ///   negative status.
    ///
    /// On error this also bumps the session-lifetime `metrics::delta_error_count`
    /// and, on the FIRST such error this session, emits a one-shot `eprintln!`
    /// diagnostic (never per-call — a caller retry-looping the same rejected
    /// buffer must not spam the console; see `metrics::bump_delta_error_count`).
    pub fn apply_deltas(&mut self, buf: &[u8]) -> i32 {
        self.apply_deltas_with_change(buf).0
    }

    /// Apply a delta and report whether accepted state actually changed.
    /// Presentation confirmation consumes this richer result; the public status
    /// API above remains byte-for-byte compatible with existing callers.
    pub(crate) fn apply_deltas_with_change(&mut self, buf: &[u8]) -> (i32, bool) {
        // METRICS (8a.1): wall-clock the whole delta apply and accumulate the
        // microseconds into `FrameMetrics.delta_apply_us`. `Instant` is the
        // monotonic wall clock on both native and `wasm32-unknown-emscripten`
        // (the native bench's `Clock` is the same `Instant` source). The inner
        // `apply_deltas_inner` carries the real work + its early returns, so the
        // timing brackets every exit path uniformly.
        let start = std::time::Instant::now();
        let result = self.apply_deltas_inner(buf);
        let micros = start.elapsed().as_micros().min(u32::MAX as u128) as u32;
        crate::metrics::with_metrics(|m| {
            m.delta_apply_us = m.delta_apply_us.saturating_add(micros)
        });

        match result {
            Ok(changed) => {
                if changed {
                    self.content_epoch = self.content_epoch.wrapping_add(1);
                }
                (0, changed)
            }
            Err(err) => {
                // A body-level rejection can occur after earlier records mutated
                // the pool. Keep cache invalidation conservative, but never call
                // the rejected frame identity-eligible.
                self.content_epoch = self.content_epoch.wrapping_add(1);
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
                         (code={code}, variant={}, buf_len={}) — the pool may be \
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

    fn apply_deltas_inner(&mut self, buf: &[u8]) -> Result<bool, DeltaError> {
        // A scene mutation may change which component-property def-ids a variant
        // subtree references, whether one reads the backdrop, or what text it
        // draws, so the cached per-variant facts are stale — the passes that read
        // them rebuild lazily. (A pan/zoom applies no delta, so the cache stays
        // warm across a whole zoom sweep.)
        //
        // This is the BLANKET answer — drop every entry — and it is raised BEFORE
        // the apply on purpose: a body-level failure can leave records 1..N-1
        // already written, including the very edits the cache summarises, and
        // there is no `applied` to say which variants those were. A successful
        // apply replaces it immediately with the precise set
        // (`invalidate_stale_variants`), so the wholesale drop only ever survives
        // a failed delta.
        self.variant_refs_dirty = true;
        let applied = apply_delta_v2(&mut self.pool, buf)?;

        if applied.bulk {
            // Full reset: new id space, new scene — rebuild the grid wholesale
            // and drop any Partial continuation (it was scheduled against the
            // previous scene's dirty set).
            // The text-layout cache (B.1): a BULK is a new id space,
            // so every cached paragraph is stale. The pre-pass would prune
            // these anyway (the pool's text versions reset), but clearing here
            // is the explicit new-scene reset.
            self.text_layout.clear();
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
            // page — at the same zoom + dpr the old tiles share the current bake factor,
            // so the factor-only ghost-prune can't drop them and `blit_visible` composes
            // them under/over the new page (worst case: switching to an EMPTY page shows
            // the whole previous one). Drop the texture pool + its companion factor /
            // content-version maps (the cached-tile drop on a scene rebuild);
            // the grid is rebuilt below, so the new page bakes fresh from blank.
            self.textures.clear();
            self.bake_factors.clear();
            self.tile_content_versions.clear();
            // Drop any retained previous-generation snapshots too — they belong to the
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
            reindex_grid(self);
            self.baked_step = self.zoom_step;
            return Ok(true);
        }

        retag_revision_only_text_layouts(
            &self.pool,
            &applied,
            &mut self.text_layout,
            &mut self.text_override_layout,
        );

        // Incremental: O(touched subtrees), not O(scene). A root-level REORDER
        // (parent 0) is bounded too — the REORDER apply reports only the moved
        // ids (9b.2), so even a full-list root reorder re-tiles O(moved).
        for id in &applied.removed {
            self.grid.remove(*id);
            self.tracked_ids.remove(id);
        }
        for id in &applied.upserted {
            update_subtree_tiles(self, *id);
        }
        // C.8 step 3: drop any cached tile texture (at ANY baked factor) whose
        // baked world footprint overlaps a touched node's region — so a
        // stale-factor texture showing the node's OLD content is invalidated
        // now, not just LRU-aged. The grid `update` above already dirtied the
        // tiles (they re-bake next schedule); this drops the outdated pixels.
        invalidate_stale_textures(self, &applied.upserted);
        // C.7 + #2/#3: a change inside a variant subtree drops the variant's shared
        // snapshot AND re-rasterizes every on-screen instance that blits it (the
        // instances sit elsewhere on the canvas — the edited subtree's own tile-dirty
        // above never reaches them). TS parity with InstanceRenderer's per-variant
        // regeneration, extended to the instance tiles the snapshot-only path missed.
        invalidate_stale_variants(self, &applied);
        // REORDER changes paint order only (membership + geometry untouched), so
        // the MOVED children's tiles must re-rasterize to show the new z-order.
        // `apply_delta_v2` already diffed old vs new order and handed us exactly
        // the ids whose index shifted (9b.2), so we re-derive only those subtrees
        // — `grid.update` dirties even on an unchanged range, which is precisely
        // what a paint-order-only change needs. A full-list root REORDER that
        // bumps ONE node now re-tiles O(moved), not O(roots): the old branch
        // walked EVERY root for `parent == 0`, the 67ms blocker the gate surfaced.
        for moved in &applied.reordered_moved {
            update_subtree_tiles(self, *moved);
        }
        // NOTE: incremental ranges are derived at the LIVE viewport scale. If a
        // delta lands MID-ZOOM (grid baked at a stale band) the touched entries
        // mix spaces until the settle re-tile bumps `bake_scale` to the live band —
        // the same accepted mid-sweep caveat as the stale-scale blit (see `render`).
        Ok(!applied.upserted.is_empty()
            || !applied.removed.is_empty()
            || !applied.reordered_moved.is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::text::{
        CachedText, OccurrenceTextLayoutKey, OccurrenceTextSource,
    };
    use crate::scene::paint_data::StrokePosition;
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ShapesPool;

    fn node(id: u32, parent: u32) -> Shape {
        Shape { id, parent, kind: Kind::Frame, w: 60.0, h: 60.0, ..Shape::default() }
    }

    fn instance(id: u32, parent: u32, variant: u32) -> Shape {
        let mut s = node(id, parent);
        s.kind = Kind::Instance;
        s.instance_variant = Some(variant);
        s
    }

    fn upserted(ids: &[u32]) -> AppliedDelta {
        AppliedDelta { upserted: ids.to_vec(), ..AppliedDelta::default() }
    }

    fn cached_text(version: u64) -> CachedText {
        CachedText {
            version,
            box_w: 120.0,
            box_h: 40.0,
            paragraphs: Vec::new(),
            stroke_paragraphs: None,
            stroke_position: StrokePosition::Center,
            block_offsets: Vec::new(),
            x_origins: Vec::new(),
            prefixes: Vec::new(),
            total_height: 20.0,
            content_width: 80.0,
            decoration_overlays: Vec::new(),
            paint_ink: None,
            pm_ranges: Vec::new(),
        }
    }

    fn retagged_layout_versions(
        pool: &ShapesPool,
        applied: &AppliedDelta,
        id: u32,
        cached_version: u64,
    ) -> (u64, u64) {
        let mut base = std::collections::HashMap::from([(id, cached_text(cached_version))]);
        let key = OccurrenceTextLayoutKey::new(
            1,
            OccurrenceTextSource::Base { node: id },
            120.0,
            40.0,
            None,
        );
        let mut occurrences =
            std::collections::HashMap::from([((id, key), cached_text(cached_version))]);

        retag_revision_only_text_layouts(pool, applied, &mut base, &mut occurrences);

        (base[&id].version, occurrences[&(id, key)].version)
    }

    #[test]
    fn revision_only_text_upserts_retag_base_and_occurrence_layouts() {
        const TEXT: u32 = 7;
        let mut pool = ShapesPool::new();
        let mut shape = node(TEXT, ROOT_PARENT);
        shape.kind = Kind::Text;
        pool.upsert(shape);
        pool.advance_unchanged_text_version(TEXT);
        pool.advance_unchanged_text_version(TEXT);

        let applied = AppliedDelta {
            revision_only_text_upserted: vec![TEXT, TEXT],
            ..AppliedDelta::default()
        };

        assert_eq!(retagged_layout_versions(&pool, &applied, TEXT, 1), (3, 3));
    }

    #[test]
    fn revision_only_text_upsert_does_not_retag_an_already_stale_layout() {
        const TEXT: u32 = 7;
        let mut pool = ShapesPool::new();
        let mut original = node(TEXT, ROOT_PARENT);
        original.kind = Kind::Text;
        pool.upsert(original);

        // A real UPSERT from an earlier buffer advanced the pool to revision 2,
        // but no render pre-pass has replaced the revision-1 layouts yet.
        let mut changed = node(TEXT, ROOT_PARENT);
        changed.kind = Kind::Text;
        changed.w = 240.0;
        pool.upsert(changed);
        // The current buffer carries one equivalent UPSERT: final revision 3.
        pool.advance_unchanged_text_version(TEXT);

        let applied = AppliedDelta {
            revision_only_text_upserted: vec![TEXT],
            ..AppliedDelta::default()
        };

        assert_eq!(retagged_layout_versions(&pool, &applied, TEXT, 1), (1, 1));
    }

    #[test]
    fn real_text_change_in_same_delta_prevents_revision_only_retag() {
        const TEXT: u32 = 7;
        let mut pool = ShapesPool::new();
        let mut original = node(TEXT, ROOT_PARENT);
        original.kind = Kind::Text;
        pool.upsert(original);

        let mut changed = node(TEXT, ROOT_PARENT);
        changed.kind = Kind::Text;
        changed.w = 240.0;
        pool.upsert(changed);
        pool.advance_unchanged_text_version(TEXT);

        let applied = AppliedDelta {
            upserted: vec![TEXT],
            revision_only_text_upserted: vec![TEXT],
            ..AppliedDelta::default()
        };

        assert_eq!(retagged_layout_versions(&pool, &applied, TEXT, 1), (1, 1));
    }

    #[test]
    fn text_removal_in_same_delta_prevents_revision_only_retag() {
        const TEXT: u32 = 7;
        let mut pool = ShapesPool::new();
        let mut shape = node(TEXT, ROOT_PARENT);
        shape.kind = Kind::Text;
        pool.upsert(shape);
        pool.advance_unchanged_text_version(TEXT);
        pool.remove(TEXT);

        let applied = AppliedDelta {
            revision_only_text_upserted: vec![TEXT],
            removed: vec![TEXT],
            ..AppliedDelta::default()
        };

        assert_eq!(retagged_layout_versions(&pool, &applied, TEXT, 1), (1, 1));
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
        // the ancestor walk alone never reaches — the inner variant is not an
        // ancestor of the outer, it is used by it.
        let pool = nested_component_scene();

        let stale = stale_variants(&pool, &upserted(&[21]));

        assert!(stale.contains(&20), "the edited variant itself");
        assert!(
            stale.contains(&10),
            "and the component that draws it, or its instances keep the old picture",
        );
    }

    #[test]
    fn editing_the_outer_component_leaves_the_inner_one_alone() {
        // Staleness flows one way — from what is drawn to whoever draws it. An
        // over-eager set would repaint every component in the file on any edit.
        let mut pool = nested_component_scene();
        pool.upsert(node(12, 10)); // more content in the OUTER variant

        let stale = stale_variants(&pool, &upserted(&[12]));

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

        let stale = stale_variants(&pool, &upserted(&[11]));

        assert!(stale.contains(&10) && stale.contains(&20));
    }
}
