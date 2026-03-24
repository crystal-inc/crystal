import { create } from 'zustand';
import { SceneGraph } from '@repo/engine/scene';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';

interface SceneState {
  graph: SceneGraph;
  version: number;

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
  reorderChildren: (parentId: string, newOrder: string[]) => void;
  updateNode: (id: string, partial: Partial<Pick<BaseNode, 'name'>>) => void;
  updateComponent: <K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ) => void;
}

export const useSceneStore = create<SceneState>((set, get) => {
  const graph = new SceneGraph();

  function bump() {
    set({ version: graph.getVersion() });
  }

  return {
    graph,
    // Monotonic counter incremented on every graph mutation. Zustand compares
    // selector results by reference — since SceneGraph mutates internal Maps
    // and arrays in place, reads like `getRootIds()` return the same reference
    // even after changes. Components subscribe to `version` instead, which is
    // a primitive that always changes, guaranteeing a re-render.
    version: 0,

    // Reads
    getNode: (id) => graph.getNode(id),
    getChildren: (id) => graph.getChildren(id),
    getParent: (id) => graph.getParent(id),
    getAncestors: (id) => graph.getAncestors(id),
    getDescendants: (id) => graph.getDescendants(id),
    getRootIds: () => graph.getRootIds(),
    getAllNodes: () => graph.getAllNodes(),

    // Writes
    addNode: (node, parentId, index) => {
      graph.addNode(node, parentId, index);
      bump();
    },
    removeNode: (id) => {
      graph.removeNode(id);
      bump();
    },
    moveNode: (id, newParentId, index) => {
      graph.moveNode(id, newParentId, index);
      bump();
    },
    reorderChildren: (parentId, newOrder) => {
      graph.reorderChildren(parentId, newOrder);
      bump();
    },
    updateNode: (id, partial) => {
      graph.updateNode(id, partial);
      bump();
    },
    updateComponent: (id, key, partial) => {
      graph.updateComponent(id, key, partial);
      bump();
    },
  };
});
