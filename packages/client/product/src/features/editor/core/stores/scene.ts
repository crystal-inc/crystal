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

import {
  useSceneNodeFromGraph,
  useSceneNodesFromGraph,
} from '../hooks/sceneNodeSubscriptions';
import { create } from 'zustand';
import type { SceneGraph } from '@repo/workspace';
import type {
  BaseNode,
  NodeComponents,
  OptionalComponentKey,
} from '@repo/engine/nodes';
import type { CollectionKey, CollectionItem } from '@repo/engine/scene';

export interface SceneState {
  /**
   * Live reference to the active page's SceneGraph. `null` during the
   * brief window between app mount and `attachSceneGraph` running for
   * the first page — after that, always a real graph until the doc is
   * torn down. Callers reading imperatively may use `requireGraph()` as
   * a non-null shorthand.
   */
  graph: SceneGraph | null;
  attachmentToken: symbol | null;
  version: number;
  structuralVersion: number;

  // --- Reads (delegate to graph) ---
  getNode: (id: string) => BaseNode | undefined;
  getChildren: (id: string) => BaseNode[];
  getParent: (id: string) => BaseNode | null;
  getAncestors: (id: string) => BaseNode[];
  getDescendants: (id: string) => BaseNode[];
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
  removeComponentPropertyValue: (id: string, defId: string) => void;

  // --- Collection writes (fills/strokes/effects) ---
  /** Collection items are addressed by `referenceId`, never by position. */
  updateCollectionItem: <K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    partial: Partial<CollectionItem<K>>,
  ) => void;
  insertCollectionItem: <K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ) => void;
  removeCollectionItem: <K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ) => void;
}

const EMPTY_MAP = new Map<string, BaseNode>();

export const createSceneStore = () =>
  create<SceneState>((_set, get) => ({
    graph: null,
    attachmentToken: null,
    version: 0,
    structuralVersion: 0,

    getNode: (id) => get().graph?.getNode(id),
    getChildren: (id) => get().graph?.getChildren(id) ?? [],
    getParent: (id) => get().graph?.getParent(id) ?? null,
    getAncestors: (id) => get().graph?.getAncestors(id) ?? [],
    getDescendants: (id) => get().graph?.getDescendants(id) ?? [],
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
      get().graph?.removeComponent(id, key);
    },
    removeComponentPropertyValue: (id, defId) => {
      get().graph?.removeComponentPropertyValue(id, defId);
    },

    updateCollectionItem: (nodeId, collection, itemId, partial) => {
      get().graph?.updateCollectionItem(nodeId, collection, itemId, partial);
    },
    insertCollectionItem: (nodeId, collection, item, index) => {
      get().graph?.insertCollectionItem(nodeId, collection, item, index);
    },
    removeCollectionItem: (nodeId, collection, itemId) => {
      get().graph?.removeCollectionItem(nodeId, collection, itemId);
    },
  }));

export const useSceneStore = createSceneStore();
/**
 * Non-null imperative accessor for the active SceneGraph. Throws if no
 * graph is mounted — callers running outside the editor (picker, boot
 * screen) should never reach this path.
 */
export function requireGraph(): SceneGraph {
  const graph = useSceneStore.getState().graph;
  if (!graph) throw new Error('requireGraph: no active SceneGraph');
  return graph;
}

/**
 * Surgical per-node subscription via SceneGraph's native `subscribeNode`.
 * Bypasses the Zustand `version` selector which interacts poorly with
 * React Compiler's auto-memoization (selector is stable, primitive number
 * may be cached, downstream hooks can miss updates). Direct subscription
 * fires only when THIS node changes — no spurious re-renders for sibling
 * node mutations either.
 *
 * Use this instead of subscribing to a global version selector — that
 * pattern interacts poorly with React Compiler's auto-memoization (the
 * primitive snapshot may be cached across version bumps, causing the
 * component to render with stale data).
 */
export function useSceneNode(nodeId: string): BaseNode | undefined {
  return useSceneNodeFromGraph(
    useSceneStore((state) => state.graph),
    nodeId,
  );
}
export function useSceneNodes(ids: readonly string[]): readonly BaseNode[] {
  return useSceneNodesFromGraph(
    useSceneStore((state) => state.graph),
    ids,
  );
}

/** Opaque attachment identity at the owning view, without retired graph retention. */
export function getSceneGraphAttachmentToken(
  store: Pick<typeof useSceneStore, 'getState'> = useSceneStore,
): symbol | null {
  return store.getState().attachmentToken;
}

export function attachSceneGraph(
  graph: SceneGraph,
  store: Pick<typeof useSceneStore, 'getState' | 'setState'> = useSceneStore,
): () => void {
  const owner = Symbol('scene-graph-attachment');
  store.setState({
    graph,
    attachmentToken: owner,
    version: graph.getVersion(),
    structuralVersion: graph.getStructuralVersion(),
  });
  const unsubscribe = graph.subscribeAll(() => {
    if (
      store.getState().attachmentToken !== owner ||
      store.getState().graph !== graph
    )
      return;
    store.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  });
  return () => {
    unsubscribe();
    if (store.getState().attachmentToken !== owner) return;
    store.setState({
      graph: null,
      attachmentToken: null,
      version: 0,
      structuralVersion: 0,
    });
  };
}
