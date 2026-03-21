import { create } from 'zustand';
import type { SceneNode, BaseNode } from '@/types/nodes';
import type { NodeStyles } from '@/types/nodes';

interface SceneState {
  nodes: Map<string, SceneNode>;
  rootIds: string[];

  // Accessors
  getNode: (id: string) => SceneNode | undefined;
  getChildren: (id: string) => SceneNode[];
  getParent: (id: string) => SceneNode | null;
  getAncestors: (id: string) => SceneNode[];
  getDescendants: (id: string) => SceneNode[];

  // Mutations
  addNode: (node: SceneNode, parentId?: string | null, index?: number) => void;
  removeNode: (id: string) => void;
  updateNode: (
    id: string,
    partial: Partial<
      Pick<
        BaseNode,
        | 'x'
        | 'y'
        | 'width'
        | 'height'
        | 'rotation'
        | 'name'
        | 'opacity'
        | 'visible'
        | 'locked'
      >
    >,
  ) => void;
  updateStyles: (id: string, partial: Partial<NodeStyles>) => void;
  updateProperties: (id: string, partial: Record<string, unknown>) => void;
  moveNode: (id: string, newParentId: string | null, index?: number) => void;
  reorderChildren: (parentId: string, newOrder: string[]) => void;
}

export const useSceneStore = create<SceneState>((set, get) => ({
  nodes: new Map(),
  rootIds: [],

  // A
  getNode: (id) => get().nodes.get(id),

  getChildren: (id) => {
    const node = get().nodes.get(id);
    if (!node) return [];
    return node.childrenIds
      .map((childId) => get().nodes.get(childId))
      .filter((n): n is SceneNode => n !== undefined);
  },

  getParent: (id) => {
    const node = get().nodes.get(id);
    if (!node || !node.parentId) return null;
    return get().nodes.get(node.parentId) ?? null;
  },

  getAncestors: (id) => {
    const ancestors: SceneNode[] = [];
    let current = get().nodes.get(id);
    while (current?.parentId) {
      const parent = get().nodes.get(current.parentId);
      if (!parent) break;
      ancestors.push(parent);
      current = parent;
    }
    return ancestors;
  },

  getDescendants: (id) => {
    const descendants: SceneNode[] = [];
    const walk = (nodeId: string) => {
      const node = get().nodes.get(nodeId);
      if (!node) return;
      for (const childId of node.childrenIds) {
        const child = get().nodes.get(childId);
        if (child) {
          descendants.push(child);
          walk(childId);
        }
      }
    };
    walk(id);
    return descendants;
  },

  // M

  addNode: (node, parentId = null, index) =>
    set((state) => {
      const nodes = new Map(state.nodes);
      const newNode = { ...node, parentId };
      nodes.set(node.id, newNode);

      let rootIds = [...state.rootIds];

      if (parentId) {
        const parent = nodes.get(parentId);
        if (parent) {
          const childrenIds = [...parent.childrenIds];
          if (index !== undefined) {
            childrenIds.splice(index, 0, node.id);
          } else {
            childrenIds.push(node.id);
          }
          nodes.set(parentId, { ...parent, childrenIds });
        }
      } else {
        if (index !== undefined) {
          rootIds.splice(index, 0, node.id);
        } else {
          rootIds.push(node.id);
        }
      }

      return { nodes, rootIds };
    }),

  removeNode: (id) =>
    set((state) => {
      const nodes = new Map(state.nodes);
      const node = nodes.get(id);
      if (!node) return state;

      // Collect all descendants to remove
      const toRemove: string[] = [id];
      const walk = (nodeId: string) => {
        const n = nodes.get(nodeId);
        if (!n) return;
        for (const childId of n.childrenIds) {
          toRemove.push(childId);
          walk(childId);
        }
      };
      walk(id);

      if (node.parentId) {
        const parent = nodes.get(node.parentId);
        if (parent) {
          nodes.set(node.parentId, {
            ...parent,
            childrenIds: parent.childrenIds.filter((cid) => cid !== id),
          });
        }
      }

      for (const removeId of toRemove) {
        nodes.delete(removeId);
      }

      const rootIds = state.rootIds.filter((rid) => rid !== id);

      return { nodes, rootIds };
    }),

  updateNode: (id, partial) =>
    set((state) => {
      const node = state.nodes.get(id);
      if (!node) return state;
      const nodes = new Map(state.nodes);
      nodes.set(id, { ...node, ...partial });
      return { nodes };
    }),

  updateStyles: (id, partial) =>
    set((state) => {
      const node = state.nodes.get(id);
      if (!node) return state;
      const nodes = new Map(state.nodes);
      nodes.set(id, { ...node, styles: { ...node.styles, ...partial } });
      return { nodes };
    }),

  updateProperties: (id, partial) =>
    set((state) => {
      const node = state.nodes.get(id);
      if (!node) return state;
      const nodes = new Map(state.nodes);
      nodes.set(id, {
        ...node,
        properties: { ...node.properties, ...partial } as SceneNode['properties'],
      } as SceneNode);
      return { nodes };
    }),

  moveNode: (id, newParentId, index) =>
    set((state) => {
      const node = state.nodes.get(id);
      if (!node) return state;
      const nodes = new Map(state.nodes);
      let rootIds = [...state.rootIds];

      // Remove from old parent
      if (node.parentId) {
        const oldParent = nodes.get(node.parentId);
        if (oldParent) {
          nodes.set(node.parentId, {
            ...oldParent,
            childrenIds: oldParent.childrenIds.filter((cid) => cid !== id),
          });
        }
      } else {
        rootIds = rootIds.filter((rid) => rid !== id);
      }

      // Add to new parent
      if (newParentId) {
        const newParent = nodes.get(newParentId);
        if (newParent) {
          const childrenIds = [...newParent.childrenIds];
          if (index !== undefined) {
            childrenIds.splice(index, 0, id);
          } else {
            childrenIds.push(id);
          }
          nodes.set(newParentId, { ...newParent, childrenIds });
        }
      } else {
        if (index !== undefined) {
          rootIds.splice(index, 0, id);
        } else {
          rootIds.push(id);
        }
      }

      nodes.set(id, { ...node, parentId: newParentId });
      return { nodes, rootIds };
    }),

  reorderChildren: (parentId, newOrder) =>
    set((state) => {
      const parent = state.nodes.get(parentId);
      if (!parent) return state;
      const nodes = new Map(state.nodes);
      nodes.set(parentId, { ...parent, childrenIds: newOrder });
      return { nodes };
    }),
}));
