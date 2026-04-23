import type { Fill, Stroke, Effect } from '@repo/paint';
import type { BaseNode, NodeComponents, OptionalComponentKey } from '../nodes/types';

/** Array-backed components on a node. Individual entries must be edited
 *  through the dedicated `*CollectionItem` methods — generic
 *  `updateComponent` does NOT patch these. */
export type CollectionKey = 'fills' | 'strokes' | 'effects';

export type CollectionItem<K extends CollectionKey> =
  K extends 'fills' ? Fill :
  K extends 'strokes' ? Stroke :
  K extends 'effects' ? Effect :
  never;

/**
 * Structural scene-graph interface that every package can target without
 * coupling to a specific implementation.
 *
 * Two classes satisfy it today:
 *   - `SceneGraph` in `@repo/engine/scene` — legacy in-memory owner used
 *     by tests and the figma importer.
 *   - `SceneGraph` in `@repo/workspace` — Yjs-backed, owned by a
 *     `WorkspaceDoc`.
 *
 * Engine helpers (`getNodeWorldBounds`, `hitTest`, `getAncestors`, …)
 * accept this interface instead of a concrete class so the same helper
 * works against whichever graph the caller holds.
 *
 * The interface lists only the read-side surface plus the handful of
 * write verbs the helpers invoke. Callers that need richer APIs should
 * keep using the concrete class type.
 */
export interface SceneGraphLike {
  // --- Reads ---
  getNode(id: string): BaseNode | undefined;
  getParent(id: string): BaseNode | null;
  getChildren(id: string): BaseNode[];
  getAncestors(id: string): BaseNode[];
  getDescendants(id: string): BaseNode[];
  getRootIds(): readonly string[];
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  getVersion(): number;
  /** Ids changed during the most recent observer batch. Empty outside a batch. */
  getRecentChangedNodeIds(): ReadonlySet<string>;

  // --- Writes ---
  addNode(node: BaseNode, parentId?: string | null, index?: number): void;
  removeNode(id: string): void;
  moveNode(id: string, newParentId: string | null, index?: number): void;
  reorderChildren(parentId: string, newOrder: readonly string[]): void;
  updateNode(id: string, partial: Partial<Pick<BaseNode, 'name'>>): void;
  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void;
  removeComponent<K extends OptionalComponentKey>(id: string, key: K): void;

  /**
   * Patch a single item inside an array-backed component (fills, strokes,
   * effects). `index` refers to the item's position in sort order.
   * Individual-field updates preserve CRDT semantics — concurrent peer
   * edits to other items / other fields of the same item merge cleanly.
   */
  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    partial: Partial<CollectionItem<K>>,
  ): void;
  /** Insert a new item into an array-backed component. When `index` is
   *  omitted, the item is appended at the end. */
  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void;
  /** Remove an item from an array-backed component by sort-order index. */
  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): void;

  // --- Batching ---
  batchUpdate(fn: () => void): void;
}
