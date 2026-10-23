import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../src/core/PresenceProvider';

export function makeNode(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  type = 'rect',
): BaseNode {
  return {
    id,
    type: type as never,
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0, ...over },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  } as unknown as BaseNode;
}

export function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  return {
    getNode: (id: string) => nodes[id],
    getParent: () => null,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: () => [],
  } as unknown as SceneGraphLike;
}

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

const vp = { x: 0, y: 0, scale: 1 };

export function inputs(graph: SceneGraphLike, selectedIds: Set<string>) {
  return {
    selectedIds,
    graph,
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
    viewport: vp,
    editingNodeId: null,
    hoveredId: null,
  };
}
