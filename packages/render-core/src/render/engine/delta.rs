use crate::render::snapshot_cache::SnapshotKey;
use crate::scene::apply_delta_v2::{AppliedDelta, apply_delta_v2};
use crate::tiles::grid::TileGrid;
use super::RenderState;
use super::tile_space::clamped_bake_scale;
use super::tiles::{invalidate_stale_textures, reindex_grid, update_subtree_tiles};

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
fn repaint_variant_instances(state: &mut RenderState, applied: &AppliedDelta) {
    // O(1) short-circuit: no instances in the scene → no shared snapshot, no repaint.
    if state.pool.instance_count() == 0 {
        return;
    }
    let mut dirty_variants: std::collections::HashSet<u32> =
        applied.dirty_variants.iter().copied().collect();
    for &id in &applied.upserted {
        dirty_variants.extend(state.pool.owning_variants_of(id));
    }
    for v in dirty_variants {
        state.snapshot_pool.invalidate(SnapshotKey::Variant(v));
        // `instances_of` returns an owned Vec so the `&state.pool` borrow ends before
        // `update_subtree_tiles` takes `&mut state` (collect-then-mutate).
        for inst in state.pool.instances_of(v) {
            update_subtree_tiles(state, inst);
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
    /// A malformed delta returns without re-indexing (apply_delta_v2 fails fast;
    /// header-level failures don't mutate the pool).
    pub fn apply_deltas(&mut self, buf: &[u8]) {
        // METRICS (8a.1): wall-clock the whole delta apply and accumulate the
        // microseconds into `FrameMetrics.delta_apply_us`. `Instant` is the
        // monotonic wall clock on both native and `wasm32-unknown-emscripten`
        // (the native bench's `Clock` is the same `Instant` source). The inner
        // `apply_deltas_inner` carries the real work + its early returns, so the
        // timing brackets every exit path uniformly.
        let start = std::time::Instant::now();
        self.apply_deltas_inner(buf);
        let micros = start.elapsed().as_micros().min(u32::MAX as u128) as u32;
        crate::metrics::with_metrics(|m| {
            m.delta_apply_us = m.delta_apply_us.saturating_add(micros)
        });
    }

    fn apply_deltas_inner(&mut self, buf: &[u8]) {
        let Ok(applied) = apply_delta_v2(&mut self.pool, buf) else {
            return;
        };

        if applied.bulk {
            // Full reset: new id space, new scene — rebuild the grid wholesale
            // and drop any Partial continuation (it was scheduled against the
            // previous scene's dirty set).
            // The text-layout cache (B.1): a BULK is a new id space,
            // so every cached paragraph is stale. The pre-pass would prune
            // these anyway (the pool's text versions reset), but clearing here
            // is the explicit new-scene reset.
            self.text_layout.clear();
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
            // content-version maps (Penpot's `remove_cached_tiles` on a scene rebuild);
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
            return;
        }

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
        repaint_variant_instances(self, &applied);
        // The `touched` set (upserted ∪ removed) drives the effect-leaf invalidation
        // below — a leaf's content change is fully captured by its OWN record, so no
        // ancestor walk is needed there (unlike variant snapshots).
        let touched: Vec<u32> = applied
            .upserted
            .iter()
            .copied()
            .chain(applied.removed.iter().copied())
            .collect();
        // 8d.1: drop the baked effect-leaf snapshot of every touched id. A leaf has
        // no children, so a content change (its geometry/fills/strokes/effects) is
        // fully captured by the node's OWN touched record — invalidating exactly the
        // touched + removed ids is precise (no ancestor walk needed, unlike instance
        // snapshots). The next render re-bakes any that are still eligible + visible.
        for id in &touched {
            self.snapshot_pool.invalidate(SnapshotKey::EffectLeaf(*id));
        }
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
    }

}
