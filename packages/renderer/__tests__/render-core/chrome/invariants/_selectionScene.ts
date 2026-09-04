/**
 * The smallest real scene the selection collector will answer for: one node, a
 * `SceneGraphLike` over a plain record, and a presence provider with no gesture
 * in flight so the committed transform is the one that counts.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec).
 *
 * The shape is the one `collectSelectionChrome.test.ts` uses, copied rather than
 * imported: that file is a runnable spec, and a spec is not a fixture library.
 */
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../../../src/core/PresenceProvider';

/** A box in the engine's own units — degrees, and side lengths. */
export interface SceneBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  skew: number;
}

export function makeNode(
  id: string,
  transform: SceneBox,
  type = 'rect',
): BaseNode {
  return {
    id,
    type: type as never,
    name: id,
    parentId: null,
    components: {
      transform: { ...transform },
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
  const getParent = (id: string): BaseNode | null => {
    const parentId = nodes[id]?.parentId;
    return parentId ? (nodes[parentId] ?? null) : null;
  };
  return {
    getNode: (id: string) => nodes[id],
    getParent,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: (id: string) => {
      const ancestors: BaseNode[] = [];
      let parent = getParent(id);
      while (parent) {
        ancestors.push(parent);
        parent = getParent(parent.id);
      }
      return ancestors;
    },
  } as unknown as SceneGraphLike;
}

/** No gesture in flight, so committed transforms win. */
export const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;
