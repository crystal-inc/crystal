import { describe, it, expect } from 'vitest';
import { collectCornerHandlesChrome } from '../../../src/render-core/chrome/collectCornerHandlesChrome';
import {
  getNodeWorldCorners,
  getRotatedCornersWorld,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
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
    appearance: {
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal',
    },
  };
  if (cornerRadius !== undefined) {
    components.cornerRadius = { cornerRadius };
  }
  return {
    id,
    type: 'rect',
    name: id,
    parentId: null,
    components,
  } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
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

function maxCornerDrift(
  actual: readonly Point[],
  expected: readonly Point[],
): number {
  return Math.max(
    ...expected.map((point) =>
      Math.min(
        ...actual.map((candidate) =>
          Math.hypot(candidate.x - point.x, candidate.y - point.y),
        ),
      ),
    ),
  );
}

describe('collectCornerHandlesChrome', () => {
  it('emits exact world handles for eligible selections and withholds them at every gate', () => {
    const graph = makeGraph({
      standard: makeNode(
        'standard',
        { x: 10, y: 20, width: 100, height: 50 },
        uniformValue(8),
      ),
      rotated: makeNode(
        'rotated',
        { width: 100, height: 100, rotation: 90 },
        uniformValue(8),
      ),
      alternate: makeNode('alternate', { x: 150 }, uniformValue(12)),
      narrow: makeNode('narrow', { width: 30 }, uniformValue(8)),
      short: makeNode('short', { height: 30 }, uniformValue(8)),
      sharp: makeNode('sharp'),
    });
    const base = baseInputs();
    const read = (ids: string[], scale = 1, transformActive = false) =>
      collectCornerHandlesChrome({
        ...base,
        graph,
        scale,
        transformActive,
        selectedIds: new Set(ids),
      });

    expect(read(['standard'])).toMatchObject({
      x: 10,
      y: 20,
      w: 100,
      h: 50,
      rotation: 0,
      radii: [8, 8, 8, 8],
    });
    expect(read(['rotated'])!.rotation).toBeCloseTo(Math.PI / 2, 6);
    expect(read(['alternate'])).not.toBeNull();
    expect(read([]), 'empty selection').toBeNull();
    expect(
      read(['standard', 'alternate']),
      'multiple selected nodes',
    ).toBeNull();
    expect(read(['sharp']), 'missing corner radius').toBeNull();
    expect(read(['standard'], 1, true), 'active transform').toBeNull();
    expect(read(['standard'], 0.3), 'zoomed-out selection').toBeNull();
    expect(read(['narrow']), 'screen width below the gate').toBeNull();
    expect(read(['short']), 'screen height below the gate').toBeNull();
  });

  it('permutes asymmetric radii through an effective ancestor mirror', () => {
    const parent = makeNode('parent', {
      width: 300,
      height: 200,
      flipHorizontal: true,
    });
    const child = {
      ...makeNode(
        'child',
        { x: 40, y: 30, width: 120, height: 80 },
        perCornerValue({
          topLeft: 4,
          topRight: 8,
          bottomRight: 12,
          bottomLeft: 16,
        }),
      ),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child });

    const result = collectCornerHandlesChrome({
      ...baseInputs(),
      selectedIds: new Set([child.id]),
      graph,
    });

    expect(result!.radii).toEqual([8, 4, 16, 12]);
  });

  it('passes through raw asymmetric radii and permutes them only during a live flip', () => {
    const node = makeNode(
      'a',
      { width: 120, height: 80, flipHorizontal: false },
      perCornerValue({
        topLeft: 4,
        topRight: 8,
        bottomRight: 12,
        bottomLeft: 16,
      }),
    );
    const graph = makeGraph({ a: node });
    const read = (presence: PresenceProvider) =>
      collectCornerHandlesChrome({
        ...baseInputs(),
        selectedIds: new Set([node.id]),
        graph,
        presence,
      });
    expect(read(noPresence)!.radii).toEqual([4, 8, 12, 16]);

    const livePresence: PresenceProvider = {
      ...noPresence,
      getLocalPresence: () => ({
        gestureId: 'live-flip',
        kind: 'resize',
        nodeIds: [node.id],
        overrides: new Map([
          [
            node.id,
            {
              transform: {
                ...node.components.transform,
                flipHorizontal: true,
              },
            },
          ],
        ]),
      }),
    } as PresenceProvider;

    expect(read(livePresence)!.radii).toEqual([8, 4, 16, 12]);
  });

  it('keeps nested skewed and mirrored corner handles on all four world corners', () => {
    const parent = makeNode('parent', {
      x: 100,
      y: 60,
      width: 300,
      height: 200,
      rotation: 25,
      skew: 50,
    });
    const child = {
      ...makeNode(
        'child',
        {
          x: 40,
          y: 30,
          width: 140,
          height: 90,
          rotation: -35,
          skew: -30,
          flipHorizontal: true,
        },
        uniformValue(12),
      ),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child });
    const worldTransformCache = new WorldTransformCache();

    const result = collectCornerHandlesChrome({
      ...baseInputs(),
      selectedIds: new Set([child.id]),
      graph,
      worldTransformCache,
    });
    const expected = getNodeWorldCorners(graph, child.id)!;

    expect(result).not.toBeNull();
    const affineResult = result! as NonNullable<typeof result> & {
      skew: number;
    };
    const actual = getRotatedCornersWorld(
      affineResult.x,
      affineResult.y,
      affineResult.w,
      affineResult.h,
      (affineResult.rotation * 180) / Math.PI,
      (affineResult.skew * 180) / Math.PI,
    );
    expect(maxCornerDrift(actual, expected)).toBeLessThan(1e-9);

    // The former projected-world-transform + local-size box missed these
    // handle corners by more than 25 px on this fixture.
    const projected = worldTransformCache.get(graph, child.id);
    const legacy = getRotatedCornersWorld(
      projected.x,
      projected.y,
      child.components.transform.width,
      child.components.transform.height,
      projected.rotation,
      projected.skew,
    );
    expect(maxCornerDrift(legacy, expected)).toBeGreaterThan(25);
  });
});
