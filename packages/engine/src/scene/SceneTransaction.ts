/**
 * The scene graph's explicit transaction: what has been written through the
 * `SceneGraph` API since the open transaction began, kept as a property-level
 * overlay on top of the committed read mirror.
 *
 * A write still goes to the backing store exactly as before. What changes is
 * how a read inside the same transaction finds it: instead of inspecting the
 * store's own change bookkeeping, `SceneGraph` asks this overlay which nodes,
 * which of their components and which placements are pending, answers
 * everything else from the committed mirror, and re-decodes only the pending
 * parts. Nothing here is Yjs-specific; the overlay is the contract a compact
 * per-property store implements natively.
 *
 * One overlay belongs to exactly one open transaction (`token`). It is
 * discarded when that transaction publishes into the committed mirror, or as
 * soon as a different transaction is found open.
 *
 * Writers outside the `SceneGraph` API that change a node inside a
 * transaction must say so (`SceneGraph.noteComponentWrite`) for reads in the
 * same transaction to see the change. A text body edited in place needs no
 * note: the read mirror holds the body by reference.
 */

import { createCacheScope } from '@repo/shared';
import type { BaseNode, NodeComponents } from '../nodes/types';
import type { CollectionKey } from './SceneGraphLike';
import { mergeChildEntries, type ChildOrderEntry } from './childOrder';

/** What a transaction did to one node's existence. A node deleted and
 * re-created under the same id within one transaction is `created`. */
export type PendingNodeLifecycle = 'existing' | 'created' | 'removed';

/** The raw placement intent last written in this transaction. The parent is
 * the stored link, not the effective one: hierarchy projection still owns
 * missing, self and cyclic parents. */
export interface PendingPlacement {
  readonly parentId: string | null;
  readonly index: string;
}

export interface PendingNodeWrite {
  lifecycle: PendingNodeLifecycle;
  /** The node's type was written; nothing of the committed node is reusable. */
  identity: boolean;
  /** A node-level field outside every component (its name) was written. */
  metadata: boolean;
  /** Components with at least one written field. */
  readonly components: Set<keyof NodeComponents>;
  placement: PendingPlacement | undefined;
  /** Collection rows written by id; a whole-collection replace records the
   * component without ids. */
  readonly collectionItems: Map<CollectionKey, Set<string>>;
}

const NO_IDS: ReadonlySet<string> = new Set();

export class SceneTransaction {
  /** Identity of the backing transaction this overlay records. */
  readonly token: object;
  /** Pending writes by node id, in first-write order. */
  readonly writes = new Map<string, PendingNodeWrite>();
  /** A node was created or removed. */
  private structuralWrites = false;
  /** A node's placement was written. */
  private placementWrites = false;
  /** A write may have broken the canonical forest (an orphan, a cycle, a
   * parent that does not exist yet), so effective parents must be projected
   * rather than read off the raw links. */
  private projectionRequired = false;
  private revisionCounter = 0;

  /**
   * Caches derived from the overlay, owned by this transaction.
   * - `decodedNodes`: a pending node decoded from the store (parent link
   *   unprojected), `null` when it no longer decodes. Invalidated per node by
   *   any record on that node; capacity is the transaction's written nodes.
   * - `projection`: effective parents of every node, valid for one
   *   `revision`; one entry.
   * Both are released when the transaction publishes (`dispose`).
   */
  private readonly cacheScope = createCacheScope();
  private readonly decodedNodes = this.cacheScope.map<
    string,
    BaseNode | null
  >();
  /** Pending placements by the parent they name; an index of `writes`, kept
   * by every placement record. */
  private readonly placedUnder = new Map<string | null, Set<string>>();
  private readonly projection = this.cacheScope.slot<{
    readonly revision: number;
    readonly parents: ReadonlyMap<string, string | null>;
  } | null>(null);
  /** Ids whose placement or existence was written, in write order (repeats
   * allowed); a child order cached below is current up to `logLength`. */
  private readonly hierarchyLog: string[] = [];
  private readonly hierarchyIds = new Set<string>();
  /** - `childOrders`: a parent's merged child order and its ids, caught up
   *   with later hierarchy writes on the next read; capacity is the parents
   *   read in this transaction. */
  private readonly childOrders = this.cacheScope.map<
    string | null,
    {
      logLength: number;
      entries: readonly ChildOrderEntry[];
      ids: readonly string[] | undefined;
    }
  >();

  constructor(token: object) {
    this.token = token;
  }

  /** Bumps on every record; derived answers keyed by it stay valid. */
  get revision(): number {
    return this.revisionCounter;
  }

  get hasStructuralWrites(): boolean {
    return this.structuralWrites;
  }

  get hasPlacementWrites(): boolean {
    return this.placementWrites;
  }

  get requiresProjection(): boolean {
    return this.projectionRequired;
  }

  get isEmpty(): boolean {
    return this.writes.size === 0;
  }

  recordCreated(id: string, placement: PendingPlacement): void {
    const write = this.touch(id);
    write.lifecycle = 'created';
    write.identity = true;
    this.place(id, write, placement);
    this.structuralWrites = true;
    this.placementWrites = true;
  }

  recordRemoved(id: string): void {
    const write = this.touch(id);
    write.lifecycle = 'removed';
    this.place(id, write, undefined);
    this.structuralWrites = true;
  }

  recordPlacement(id: string, placement: PendingPlacement): void {
    this.place(id, this.touch(id), placement);
    this.placementWrites = true;
  }

  /**
   * The ids whose pending placement names `parentId` as their parent, in
   * first-placement order. A child-order read inside a transaction merges
   * them into the committed children; scanning every pending write instead
   * made each such read cost the whole transaction, quadratic for a large
   * paste written in one batch.
   */
  pendingPlacedUnder(parentId: string | null): ReadonlySet<string> {
    return this.placedUnder.get(parentId) ?? NO_IDS;
  }

  /**
   * Children of `parentId` in this transaction, given its committed sorted
   * children, while every effective parent is a raw link (no projection).
   * The first read merges the pending writes into `committed`; later reads
   * merge only what was written since, so an insert-then-read loop costs one
   * placement per insert rather than a sort of the whole sibling list.
   */
  childEntriesOf(
    parentId: string | null,
    committed: readonly ChildOrderEntry[],
  ): readonly ChildOrderEntry[] {
    return this.childOrderOf(parentId, committed).entries;
  }

  childIdsOf(
    parentId: string | null,
    committed: readonly ChildOrderEntry[],
  ): readonly string[] {
    const order = this.childOrderOf(parentId, committed);
    order.ids ??= order.entries.map(({ id }) => id);
    return order.ids;
  }

  private childOrderOf(
    parentId: string | null,
    committed: readonly ChildOrderEntry[],
  ): {
    logLength: number;
    entries: readonly ChildOrderEntry[];
    ids: readonly string[] | undefined;
  } {
    let order = this.childOrders.get(parentId);
    const logLength = this.hierarchyLog.length;
    if (order?.logLength === logLength) return order;
    let entries: readonly ChildOrderEntry[];
    if (!order) {
      entries = mergeChildEntries(
        committed,
        this.hierarchyIds,
        this.placedEntries(this.pendingPlacedUnder(parentId), parentId),
      );
    } else {
      const changed = new Set(this.hierarchyLog.slice(order.logLength));
      entries = mergeChildEntries(
        order.entries,
        changed,
        this.placedEntries(changed, parentId),
      );
    }
    if (order && entries === order.entries) {
      order.logLength = logLength;
      return order;
    }
    order = { logLength, entries, ids: undefined };
    this.childOrders.set(parentId, order);
    return order;
  }

  private placedEntries(
    ids: Iterable<string>,
    parentId: string | null,
  ): ChildOrderEntry[] {
    const out: ChildOrderEntry[] = [];
    for (const id of ids) {
      const write = this.writes.get(id)!;
      if (
        write.lifecycle !== 'removed' &&
        write.placement?.parentId === parentId
      )
        out.push({ id, index: write.placement.index });
    }
    return out;
  }

  private place(
    id: string,
    write: PendingNodeWrite,
    placement: PendingPlacement | undefined,
  ): void {
    this.hierarchyLog.push(id);
    this.hierarchyIds.add(id);
    if (write.placement)
      this.placedUnder.get(write.placement.parentId)?.delete(id);
    write.placement = placement;
    if (!placement) return;
    let ids = this.placedUnder.get(placement.parentId);
    if (!ids) {
      ids = new Set();
      this.placedUnder.set(placement.parentId, ids);
    }
    ids.add(id);
  }

  recordComponent(id: string, component: keyof NodeComponents): void {
    this.touch(id).components.add(component);
  }

  recordCollectionItem(
    id: string,
    collection: CollectionKey,
    itemId: string | undefined,
  ): void {
    const write = this.touch(id);
    write.components.add(collection);
    if (itemId === undefined) return;
    let ids = write.collectionItems.get(collection);
    if (!ids) {
      ids = new Set();
      write.collectionItems.set(collection, ids);
    }
    ids.add(itemId);
  }

  recordMetadata(id: string): void {
    this.touch(id).metadata = true;
  }

  recordIdentity(id: string): void {
    this.touch(id).identity = true;
  }

  /** Effective parents can no longer be read off the raw links. */
  requireProjection(): void {
    if (this.projectionRequired) return;
    this.projectionRequired = true;
    this.revisionCounter++;
  }

  decodedNode(id: string): BaseNode | null | undefined {
    return this.decodedNodes.get(id);
  }

  rememberDecodedNode(id: string, node: BaseNode | null): void {
    this.decodedNodes.set(id, node);
  }

  projectedParents(): ReadonlyMap<string, string | null> | undefined {
    const cached = this.projection.current;
    return cached?.revision === this.revisionCounter
      ? cached.parents
      : undefined;
  }

  rememberProjectedParents(parents: ReadonlyMap<string, string | null>): void {
    this.projection.current = { revision: this.revisionCounter, parents };
  }

  dispose(): void {
    this.cacheScope.dispose();
  }

  private touch(id: string): PendingNodeWrite {
    this.revisionCounter++;
    this.decodedNodes.delete(id);
    let write = this.writes.get(id);
    if (!write) {
      write = {
        lifecycle: 'existing',
        identity: false,
        metadata: false,
        components: new Set(),
        placement: undefined,
        collectionItems: new Map(),
      };
      this.writes.set(id, write);
    }
    return write;
  }
}
