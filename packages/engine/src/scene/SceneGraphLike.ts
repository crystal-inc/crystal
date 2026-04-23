import type { BaseNode, NodeComponents, OptionalComponentKey } from '../nodes/types';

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

  // --- Batching ---
  batchUpdate(fn: () => void): void;
}
