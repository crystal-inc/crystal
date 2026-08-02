use crate::scene::apply_delta_v2::{AppliedDelta, DeltaError, apply_delta_v2};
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
        // B.1a — a variant content change stales ALL its override groups (every
        // `(v, props_hash)`), not just the zero-override key.
        state.snapshot_pool.invalidate_variant(v);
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
        // BLOK 3.3: any applied delta may change any tile's content fingerprint.
        self.content_epoch = self.content_epoch.wrapping_add(1);
        // AN IN-FLIGHT EXPORT IS CANCELLED BY A SCENE CHANGE. A job captured its
        // root list, its surface size (for a node export, derived from bounds) and
        // a partial paint of the OLD scene. Resuming across a delta would emit a
        // hybrid of two documents, so the scene change wins and the caller
        // re-requests. This is what makes byte-identity with a single-step export a
        // real invariant rather than an assumption.
        //
        // Cancelled BEFORE the buffer is even parsed, deliberately: a body-level
        // rejection can leave the pool partially mutated (see the status-code
        // contract above), so "the delta was rejected" is not a promise that the
        // scene the job captured is still intact.
        self.pending_export = None;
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
            Ok(()) => 0,
            Err(err) => {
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
                code
            }
        }
    }

    fn apply_deltas_inner(&mut self, buf: &[u8]) -> Result<(), DeltaError> {
        let applied = apply_delta_v2(&mut self.pool, buf)?;

        // A scene mutation may change which component-property def-ids a variant
        // subtree references, so the B.1a `variant_refs` cache is now stale — the
        // snapshot pre-pass rebuilds it lazily. (A pan/zoom applies no delta, so
        // the cache stays warm across a whole zoom sweep — finding #3.)
        self.variant_refs_dirty = true;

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
            return Ok(());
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
        Ok(())
    }

}
