import { create } from 'zustand';
import { SceneGraph } from '@repo/engine/scene';
import type { BaseNode, NodeComponents, OptionalComponentKey } from '@repo/engine/nodes';

interface SceneState {
  graph: SceneGraph;
  version: number;
  structuralVersion: number;

  // --- Reads (delegate to graph) ---
  getNode: (id: string) => BaseNode | undefined;
  getNodeVersion: (id: string) => number;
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
}

export const useSceneStore = create<SceneState>((set, get) => {
  // Start with a placeholder graph; the real graph comes from workspace store
  // via setState() when a workspace is loaded or page is switched.
  // All delegates below read `get().graph` so they always use the current reference.

  function bump() {
    const g = get().graph;
    set({ version: g.getVersion() });
  }

  function bumpStructural() {
    const g = get().graph;
    set({ version: g.getVersion(), structuralVersion: g.getStructuralVersion() });
  }

  return {
    graph: new SceneGraph(),
    // Monotonic counters for Zustand change detection. `version` bumps on every
    // graph mutation (including property edits). `structuralVersion` bumps only
    // on structural changes (add/remove/move/reorder). Components that only care
    // about structure (e.g. LayerTree) subscribe to `structuralVersion` to avoid
    // re-renders on property-only changes like transform updates.
    version: 0,
    structuralVersion: 0,

    // Reads
    getNode: (id) => get().graph.getNode(id),
    getNodeVersion: (id) => get().graph.getNodeVersion(id),
    getChildren: (id) => get().graph.getChildren(id),
    getParent: (id) => get().graph.getParent(id),
    getAncestors: (id) => get().graph.getAncestors(id),
    getDescendants: (id) => get().graph.getDescendants(id),
    getRootIds: () => get().graph.getRootIds(),
    getAllNodes: () => get().graph.getAllNodes(),

    // Writes
    addNode: (node, parentId, index) => {
      get().graph.addNode(node, parentId, index);
      bumpStructural();
    },
    removeNode: (id) => {
      get().graph.removeNode(id);
      bumpStructural();
    },
    moveNode: (id, newParentId, index) => {
      get().graph.moveNode(id, newParentId, index);
      bumpStructural();
    },
    reorderChildren: (parentId, newOrder) => {
      get().graph.reorderChildren(parentId, newOrder);
      bumpStructural();
    },
    updateNode: (id, partial) => {
      get().graph.updateNode(id, partial);
      bump();
    },
    updateComponent: (id, key, partial) => {
      get().graph.updateComponent(id, key, partial);
      bump();
    },
    removeComponent: (id, key) => {
      get().graph.removeComponent(id, key);
      bump();
    },
  };
});
