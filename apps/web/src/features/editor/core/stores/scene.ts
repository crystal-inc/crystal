/**
 * Scene Zustand store — thin reactive shim over the active page's
 * `SceneGraph` (from `@repo/workspace`). The SceneGraph is the owner; this
 * store just holds the reactive `graph` reference and bumps `version` /
 * `structuralVersion` counters when the adapter's `subscribeAll` fires.
 *
 * Reads/writes are preserved as-is from the prior engine store so consumer
 * hooks don't change (they still call `useSceneStore(s => s.graph.getNode(id))`
 * or use the exposed delegate methods). Next iteration of the refactor
 * moves those consumers to direct `WorkspaceDoc` subscriptions and deletes
 * this store entirely.
 */

import { create } from 'zustand';
import type { SceneGraph } from '@repo/workspace';
import type { BaseNode, NodeComponents, OptionalComponentKey } from '@repo/engine/nodes';

interface SceneState {
  graph: SceneGraph | null;
  version: number;
  structuralVersion: number;

  // --- Reads (delegate to graph) ---
  getNode: (id: string) => BaseNode | undefined;
  /** Compat: returns the store-level `version` so existing `useMemo` deps
   *  still invalidate on any change. Finer-grained per-node reactivity is
   *  achieved via the reference-stable POJO returned by `getNode`. */
  getNodeVersion: (id: string) => number;
  getChildren: (id: string) => BaseNode[];
  getParent: (id: string) => BaseNode | null;
  getRootIds: () => readonly string[];
  getAllNodes: () => ReadonlyMap<string, BaseNode>;

  // --- Writes ---
  addNode: (node: BaseNode, parentId?: string | null, index?: number) => void;
  removeNode: (id: string) => void;
  moveNode: (id: string, newParentId: string | null, index?: number) => void;
  reorderChildren: (parentId: string, newOrder: readonly string[]) => void;
  updateNode: (id: string, partial: Partial<Pick<BaseNode, 'name'>>) => void;
  updateComponent: <K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ) => void;
  removeComponent: <K extends OptionalComponentKey>(id: string, key: K) => void;
}

const EMPTY_MAP = new Map<string, BaseNode>();

export const useSceneStore = create<SceneState>((set, get) => ({
  graph: null,
  version: 0,
  structuralVersion: 0,

  getNode: (id) => get().graph?.getNode(id),
  getNodeVersion: (_id) => get().version,
  getChildren: (id) => get().graph?.getChildren(id) ?? [],
  getParent: (id) => get().graph?.getParent(id) ?? null,
  getRootIds: () => get().graph?.getRootIds() ?? [],
  getAllNodes: () => get().graph?.getAllNodes() ?? EMPTY_MAP,

  addNode: (node, parentId, index) => {
    get().graph?.addNode(node, parentId ?? undefined, index);
  },
  removeNode: (id) => {
    get().graph?.removeNode(id);
  },
  moveNode: (id, newParentId, index) => {
    get().graph?.moveNode(id, newParentId, index);
  },
  reorderChildren: (parentId, newOrder) => {
    get().graph?.reorderChildren(parentId, newOrder);
  },
  updateNode: (id, partial) => {
    get().graph?.updateNode(id, partial);
  },
  updateComponent: (id, key, partial) => {
    get().graph?.updateComponent(id, key, partial);
  },
  removeComponent: (id, key) => {
    get().graph?.removeComponent(id, key as keyof NodeComponents);
  },
}));

/**
 * Called by the workspace bootstrap after mounting a `WorkspaceDoc`.
 * Wires the active-page graph and a subscribeAll listener that bumps
 * version counters on every adapter batch.
 */
export function attachSceneGraph(graph: SceneGraph): () => void {
  useSceneStore.setState({
    graph,
    version: graph.getVersion(),
    structuralVersion: graph.getStructuralVersion(),
  });
  return graph.subscribeAll(() => {
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  });
}
