import { create } from 'zustand';
import { SceneGraph } from '@repo/engine/scene';
import type { BaseNode, NodeComponents, OptionalComponentKey } from '@repo/engine/nodes';
import type { ColorStyle } from '@repo/paint';

interface SceneState {
  graph: SceneGraph;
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
  reorderChildren: (parentId: string, newOrder: string[]) => void;
  updateNode: (id: string, partial: Partial<Pick<BaseNode, 'name'>>) => void;
  updateComponent: <K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ) => void;
  removeComponent: <K extends OptionalComponentKey>(id: string, key: K) => void;
  addColorStyle: (style: ColorStyle) => void;
  updateColorStyle: (id: string, partial: Partial<Omit<ColorStyle, 'id'>>) => void;
  removeColorStyle: (id: string) => void;
}

export const useSceneStore = create<SceneState>((set, get) => {
  const graph = new SceneGraph();

  function bump() {
    set({ version: graph.getVersion() });
  }

  function bumpStructural() {
    set({ version: graph.getVersion(), structuralVersion: graph.getStructuralVersion() });
  }

  return {
    graph,
    // Monotonic counters for Zustand change detection. `version` bumps on every
    // graph mutation (including property edits). `structuralVersion` bumps only
    // on structural changes (add/remove/move/reorder). Components that only care
    // about structure (e.g. LayerTree) subscribe to `structuralVersion` to avoid
    // re-renders on property-only changes like transform updates.
    version: 0,
    structuralVersion: 0,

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
      bumpStructural();
    },
    removeNode: (id) => {
      graph.removeNode(id);
      bumpStructural();
    },
    moveNode: (id, newParentId, index) => {
      graph.moveNode(id, newParentId, index);
      bumpStructural();
    },
    reorderChildren: (parentId, newOrder) => {
      graph.reorderChildren(parentId, newOrder);
      bumpStructural();
    },
    updateNode: (id, partial) => {
      graph.updateNode(id, partial);
      bump();
    },
    updateComponent: (id, key, partial) => {
      graph.updateComponent(id, key, partial);
      bump();
    },
    removeComponent: (id, key) => {
      graph.removeComponent(id, key);
      bump();
    },
    addColorStyle: (style) => {
      get().graph.addColorStyle(style);
      bump();
    },
    updateColorStyle: (id, partial) => {
      get().graph.updateColorStyle(id, partial);
      bump();
    },
    removeColorStyle: (id) => {
      get().graph.removeColorStyle(id);
      bump();
    },
  };
});
