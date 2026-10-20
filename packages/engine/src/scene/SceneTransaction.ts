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
  private readonly decodedNodes = this.cacheScope.map<string, BaseNode | null>();
  private readonly projection = this.cacheScope.slot<{
    readonly revision: number;
    readonly parents: ReadonlyMap<string, string | null>;
  } | null>(null);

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
    write.placement = placement;
    this.structuralWrites = true;
    this.placementWrites = true;
  }

  recordRemoved(id: string): void {
    const write = this.touch(id);
    write.lifecycle = 'removed';
    write.placement = undefined;
    this.structuralWrites = true;
  }

  recordPlacement(id: string, placement: PendingPlacement): void {
    this.touch(id).placement = placement;
    this.placementWrites = true;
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
