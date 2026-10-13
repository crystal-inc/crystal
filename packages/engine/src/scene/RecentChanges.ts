/**
 * Change-accumulator collaborator for `SceneGraph`. Owns the three dirty-id
 * sets and — critically — THE DRAIN-ORDER CONTRACT between
 * `drainChangedNodeIds()` and `drainTouchedComponents()`. Isolating this state
 * here is what keeps the aggressive split safe: the ordering invariant the
 * renderer's `DirtyTracker` depends on lives in one place.
 *
 * Both accumulators UNION across observer batches, then swap-and-clear on drain.
 */

import type { NodeComponents } from '../nodes/types';
import { getOrCreateSet } from '../utils/collection';

export class RecentChanges {
  /**
   * Ids touched during the CURRENT observer batch. Reset via `clearBatch()` in
   * `handleObserver.finally`. Consumed by the batch's own `fanOut` step
   * (`subscribeAll` callbacks receive a snapshot of this set).
   */
  private changedNodeIds = new Set<string>();
  /**
   * Ids accumulated across observer batches since the last
   * `drainChangedNodeIds()` call. Polling consumers (e.g. the renderer's
   * `DirtyTracker`, which runs on the next rAF tick) drain this set —
   * it survives the observer's `finally` clear of `changedNodeIds`.
   */
  private pendingChangedNodeIds = new Set<string>();
  /**
   * Per-node set of component keys touched (via incremental component edits)
   * across observer batches since the last `drainTouchedComponents()`
   * call — the precise companion to `pendingChangedNodeIds`. Populated ONLY
   * for the `'touched'` op (incremental component edits); structural ops
   * (`'added'` / `'recreated'` / `'removed'`) are deliberately ABSENT here so
   * a polling consumer reads "id in changed-ids but absent from touched-map"
   * as "full update".
   *
   * Lockstep invariant: this map must never leak stale entries past a drain
   * of `pendingChangedNodeIds`. Guaranteed two ways — `drainTouchedComponents`
   * swaps its own map empty, AND `drainChangedNodeIds` ALSO clears this
   * map. The second guarantee matters because a consumer's page-switch
   * stale-discard path drains ids only (renderer's `DirtyTracker`); clearing
   * here keeps the two accumulators consistent regardless of which getter the
   * consumer calls.
   */
  private pendingTouchedComponents = new Map<
    string,
    Set<keyof NodeComponents>
  >();
  private pendingTransformPositionOnly = new Map<string, boolean>();
  private pendingFullChanges = new Set<string>();

  /** Record `id` as changed in the current batch AND in the cross-batch
   *  accumulator (every NodeOp records here). */
  recordChanged(id: string): void {
    this.changedNodeIds.add(id);
    this.pendingChangedNodeIds.add(id);
  }

  /** A hierarchy change needs a full update even after earlier component edits. */
  recordFullChange(id: string): void {
    this.recordChanged(id);
    this.pendingFullChanges.add(id);
    this.pendingTouchedComponents.delete(id);
    this.pendingTransformPositionOnly.delete(id);
  }

  /** Union `prefixes` into the per-node touched-components accumulator. ONLY
   *  the `'touched'` op calls this; structural ops stay absent (= full update
   *  signal). No-op for an empty / absent prefix set. */
  recordTouched(
    id: string,
    prefixes: ReadonlySet<keyof NodeComponents> | undefined,
  ): void {
    if (this.pendingFullChanges.has(id)) return;
    if (!prefixes || prefixes.size === 0) return;
    const acc = getOrCreateSet(this.pendingTouchedComponents, id);
    for (const p of prefixes) acc.add(p);
  }

  recordTransformPositionOnly(
    id: string,
    positionOnly: boolean | undefined,
  ): void {
    if (this.pendingFullChanges.has(id)) return;
    if (positionOnly === undefined) return;
    this.pendingTransformPositionOnly.set(
      id,
      (this.pendingTransformPositionOnly.get(id) ?? true) && positionOnly,
    );
  }

  drainTransformPositionOnly(): ReadonlyMap<string, boolean> {
    const out = this.pendingTransformPositionOnly;
    this.pendingTransformPositionOnly = new Map();
    return out;
  }

  /** The live per-batch dirty set (the reference, not a copy) — `fanOut` reads
   *  it and passes it to `subscribeAll` callbacks. */
  currentBatch(): ReadonlySet<string> {
    return this.changedNodeIds;
  }

  /** Reset the per-batch set (called from `handleObserver.finally`). */
  clearBatch(): void {
    this.changedNodeIds = new Set();
  }

  /**
   * Drains the set of ids changed since the last call. Accumulates across
   * observer batches so a polling consumer (e.g. the renderer's
   * `DirtyTracker`, which runs on the next rAF tick) sees every mutation
   * even if several batches fired between polls.
   *
   * Side effect: also clears the touched-component and precise transform
   * accumulators (see their drain methods).
   */
  drainChangedNodeIds(): ReadonlySet<string> {
    const out = this.pendingChangedNodeIds;
    this.pendingChangedNodeIds = new Set();
    this.pendingFullChanges.clear();
    // Lockstep: clear the touched accumulator alongside the id accumulator so
    // a consumer that drains ids only (e.g. the renderer's page-switch
    // stale-discard) can't leak stale touched keys into the next poll.
    if (this.pendingTouchedComponents.size > 0) {
      this.pendingTouchedComponents = new Map();
    }
    this.pendingTransformPositionOnly = new Map();
    return out;
  }

  /**
   * Drains the per-node component keys touched since the last call — the
   * precise companion to `drainChangedNodeIds()`. Returns only nodes that
   * received incremental component edits (`'touched'` op); nodes that were
   * added / recreated / removed are ABSENT (a polling consumer treats "in
   * changed-ids but absent here" as a full update). Accumulates (unions)
   * across observer batches, then swap-and-clears so the next call starts
   * fresh — mirrors `drainChangedNodeIds()`.
   *
   * NOTE: `drainChangedNodeIds()` clears this accumulator as a side effect
   * (so the page-switch stale-discard path can't leak). Consumers draining
   * BOTH in the same poll MUST call `drainTouchedComponents()` BEFORE
   * `drainChangedNodeIds()`, or this returns empty.
   */
  drainTouchedComponents(): ReadonlyMap<
    string,
    ReadonlySet<keyof NodeComponents>
  > {
    const out = this.pendingTouchedComponents;
    this.pendingTouchedComponents = new Map();
    return out;
  }
}
