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

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { SceneGraph } from '@repo/workspace';
import type { BaseNode, NodeComponents, OptionalComponentKey } from '@repo/engine/nodes';
import type { CollectionKey, CollectionItem } from '@repo/engine/scene';
import { applyMarkToYFragment, applyParagraphAttrToYFragment } from '@repo/engine/nodes/text/markOps';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { editLabelFor } from '@/features/editor/core/constants/editLabels';

export interface SceneState {
  /**
   * Live reference to the active page's SceneGraph. `null` during the
   * brief window between app mount and `attachSceneGraph` running for
   * the first page — after that, always a real graph until the doc is
   * torn down. Callers reading imperatively may use `requireGraph()` as
   * a non-null shorthand.
   */
  graph: SceneGraph | null;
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

  // --- Text mark / paragraph-attr writes ---
  applyTextMark: (
    nodeId: string,
    markName: string,
    value: unknown,
    options?: { variableRef?: string | null; range?: { from: number; to: number } },
  ) => void;
  applyParagraphAttr: (
    nodeId: string,
    attrName: string,
    value: unknown,
    options?: { range?: { from: number; to: number } },
  ) => void;

  // --- Collection writes (fills/strokes/effects) ---
  updateCollectionItem: <K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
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
    index: number,
  ) => void;
}

const EMPTY_MAP = new Map<string, BaseNode>();

export const useSceneStore = create<SceneState>((_set, get) => ({
  graph: null,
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

  applyTextMark: (nodeId, markName, value, options = {}) => {
    const doc = getCurrentDoc();
    const node = get().graph?.getNode(nodeId);
    if (!doc || !node?.components.text) return;
    doc.atomic(editLabelFor(markName), () => {
      applyMarkToYFragment(node.components.text!.doc, markName, value, options);
    }).catch((e) => console.error('Edit text failed:', e));
  },

  applyParagraphAttr: (nodeId, attrName, value, options = {}) => {
    const doc = getCurrentDoc();
    const node = get().graph?.getNode(nodeId);
    if (!doc || !node?.components.text) return;
    doc.atomic(editLabelFor(attrName), () => {
      applyParagraphAttrToYFragment(node.components.text!.doc, attrName, value, options);
    }).catch((e) => console.error('Edit text failed:', e));
  },

  updateCollectionItem: (nodeId, collection, index, partial) => {
    get().graph?.updateCollectionItem(nodeId, collection, index, partial);
  },
  insertCollectionItem: (nodeId, collection, item, index) => {
    get().graph?.insertCollectionItem(nodeId, collection, item, index);
  },
  removeCollectionItem: (nodeId, collection, index) => {
    get().graph?.removeCollectionItem(nodeId, collection, index);
  },
}));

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
const NOOP_UNSUB = () => {};
export function useSceneNode(nodeId: string): BaseNode | undefined {
  const graph = useSceneStore((s) => s.graph);
  return useSyncExternalStore(
    useCallback(
      (cb) => (graph ? graph.subscribeNode(nodeId, cb) : NOOP_UNSUB),
      [graph, nodeId],
    ),
    useCallback(() => graph?.getNode(nodeId), [graph, nodeId]),
  );
}

/**
 * Multi-node companion to `useSceneNode`. Subscribes to every id via
 * `graph.subscribeNode(id, cb)` — precise updates (no spurious re-renders
 * when unrelated nodes change), no `version`-selector caching pitfall.
 * Missing ids are filtered out.
 *
 * The snapshot is reference-stable across renders when the underlying node
 * shadows haven't changed — required because `useSyncExternalStore` uses
 * `Object.is` to detect updates, and a fresh array each call would cause an
 * infinite re-render loop. Engine's shadow cache reuses node refs across
 * unchanged batches, so element-wise `Object.is` comparison suffices.
 *
 * `ids.join(',')` is the cheap stable key — `ids` array identity may change
 * across renders, the joined string is what we actually care about.
 */
const EMPTY_NODES: readonly BaseNode[] = Object.freeze([]);
export function useSceneNodes(ids: readonly string[]): readonly BaseNode[] {
  const graph = useSceneStore((s) => s.graph);
  const cacheRef = useRef<readonly BaseNode[]>(EMPTY_NODES);
  const idsKey = ids.join(',');
  return useSyncExternalStore(
    useCallback(
      (cb) => {
        if (!graph) return NOOP_UNSUB;
        const unsubs = ids.map((id) => graph.subscribeNode(id, cb));
        return () => {
          for (const u of unsubs) u();
        };
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
      [graph, idsKey],
    ),
    useCallback(() => {
      if (!graph) {
        if (cacheRef.current !== EMPTY_NODES) cacheRef.current = EMPTY_NODES;
        return cacheRef.current;
      }
      const next: BaseNode[] = [];
      for (const id of ids) {
        const n = graph.getNode(id);
        if (n) next.push(n);
      }
      const prev = cacheRef.current;
      if (prev.length === next.length && prev.every((n, i) => Object.is(n, next[i]))) {
        return prev;
      }
      cacheRef.current = next;
      return next;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
    }, [graph, idsKey]),
  );
}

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
