import { describe, it, expect } from 'vitest';
import { collectCornerHandlesChrome } from '../../../src/render-core/chrome/collectCornerHandlesChrome';
import { WorldTransformCache } from '@repo/engine/geometry';
import { type BaseNode, type CornerRadius } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { perCornerValue, uniformValue } from '@repo/shared';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';

function makeNode(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  cornerRadius?: CornerRadius,
): BaseNode {
  const components: Record<string, unknown> = {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, ...over },
    appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
  };
  if (cornerRadius !== undefined) {
    components.cornerRadius = { cornerRadius };
  }
  return { id, type: 'rect', name: id, parentId: null, components } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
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

// A fresh cache per call — the cache keys on graph version + id, so a shared
// instance would return a prior test's transform for the reused id 'a'.
const baseInputs = () => ({
  transformActive: false,
  scale: 1,
  presence: noPresence,
  worldTransformCache: new WorldTransformCache(),
});

describe('collectCornerHandlesChrome', () => {
  it('returns null when nothing is selected', () => {
    const graph = makeGraph({ a: makeNode('a', {}, uniformValue(8)) });
    expect(
      collectCornerHandlesChrome({ ...baseInputs(), selectedIds: new Set(), graph }),
    ).toBeNull();
  });

  it('returns null for a multi-selection', () => {
    const graph = makeGraph({
      a: makeNode('a', {}, uniformValue(8)),
      b: makeNode('b', {}, uniformValue(8)),
    });
    expect(
      collectCornerHandlesChrome({ ...baseInputs(), selectedIds: new Set(['a', 'b']), graph }),
    ).toBeNull();
  });

  it('returns null when the node has no cornerRadius component', () => {
    const graph = makeGraph({ a: makeNode('a') });
    expect(
      collectCornerHandlesChrome({ ...baseInputs(), selectedIds: new Set(['a']), graph }),
    ).toBeNull();
  });

  it('returns null while a transform gesture is active', () => {
    const graph = makeGraph({ a: makeNode('a', {}, uniformValue(8)) });
    expect(
      collectCornerHandlesChrome({
        ...baseInputs(),
        transformActive: true,
        selectedIds: new Set(['a']),
        graph,
      }),
    ).toBeNull();
  });

  it('returns null when the node is below the 40px screen-size gate on either axis', () => {
    // 100×100 world @ scale 0.3 → 30px screen, below CORNER_RADIUS_MIN_SIZE (40).
    const graph = makeGraph({
      a: makeNode('a', { width: 100, height: 100 }, uniformValue(8)),
    });
    expect(
      collectCornerHandlesChrome({
        ...baseInputs(),
        scale: 0.3,
        selectedIds: new Set(['a']),
        graph,
      }),
    ).toBeNull();

    // Tall but narrow: width below the gate at scale 1.
    const graph2 = makeGraph({
      a: makeNode('a', { width: 30, height: 100 }, uniformValue(8)),
    });
    expect(
      collectCornerHandlesChrome({ ...baseInputs(), selectedIds: new Set(['a']), graph: graph2 }),
    ).toBeNull();
  });

  it('emits the world box + uniform radius broadened to four corners', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }, uniformValue(8)),
    });
    const result = collectCornerHandlesChrome({
      ...baseInputs(),
      selectedIds: new Set(['a']),
      graph,
    });
    expect(result).not.toBeNull();
    expect(result!.x).toBe(10);
    expect(result!.y).toBe(20);
    expect(result!.w).toBe(100);
    expect(result!.h).toBe(50);
    expect(result!.rotation).toBe(0);
    expect(result!.radii).toEqual([8, 8, 8, 8]);
  });

  it('passes a per-corner radius straight through (raw radii, no inset math)', () => {
    const graph = makeGraph({
      a: makeNode(
        'a',
        { width: 120, height: 80 },
        perCornerValue({ topLeft: 4, topRight: 8, bottomRight: 12, bottomLeft: 16 }),
      ),
    });
    const result = collectCornerHandlesChrome({
      ...baseInputs(),
      selectedIds: new Set(['a']),
      graph,
    });
    expect(result!.radii).toEqual([4, 8, 12, 16]);
  });

  it('converts world rotation from degrees to radians on the wire', () => {
    const graph = makeGraph({
      a: makeNode('a', { width: 100, height: 100, rotation: 90 }, uniformValue(8)),
    });
    const result = collectCornerHandlesChrome({
      ...baseInputs(),
      selectedIds: new Set(['a']),
      graph,
    });
    expect(result!.rotation).toBeCloseTo(Math.PI / 2, 6);
  });
});
