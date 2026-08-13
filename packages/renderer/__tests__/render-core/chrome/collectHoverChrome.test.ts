import { describe, it, expect } from 'vitest';
import { collectHoverChrome } from '../../../src/render-core/chrome/collectHoverChrome';
import {
  getNodeWorldCorners,
  getRotatedCornersWorld,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';

function makeNode(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  components: Partial<BaseNode['components']> = {},
): BaseNode {
  return {
    id,
    type: 'rect' as never,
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
      ...components,
    },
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

function inputs(over: Partial<Parameters<typeof collectHoverChrome>[0]>) {
  return {
    hoveredId: null,
    selectedIds: new Set<string>(),
    tool: 'move',
    graph: makeGraph({}),
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
    ...over,
  };
}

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

function hoverCorners(
  box: NonNullable<ReturnType<typeof collectHoverChrome>>,
): Point[] {
  return getRotatedCornersWorld(
    box.x,
    box.y,
    box.w,
    box.h,
    (box.rotation * 180) / Math.PI,
    (box.skew * 180) / Math.PI,
  );
}

describe('collectHoverChrome', () => {
  it('returns null when nothing is hovered', () => {
    expect(collectHoverChrome(inputs({ hoveredId: null }))).toBeNull();
  });

  it('returns the hovered node world box under the move tool', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 80, height: 40 }),
    });
    const box = collectHoverChrome(inputs({ hoveredId: 'a', graph }));
    expect(box).toEqual({
      x: 10,
      y: 20,
      w: 80,
      h: 40,
      rotation: 0,
      skew: 0,
      usesComponentAccent: false,
    });
  });

  it.each([
    ['componentVariant', { componentVariant: { coordinates: {} } }],
    [
      'component set',
      { componentSet: { defaultVariantId: 'variant', variantAxes: [] } },
    ],
    ['instance', { instance: { componentSetId: 'componentVariant' } }],
  ] as const)(
    'marks a hovered %s for the component accent',
    (_family, components) => {
      const graph = makeGraph({ a: makeNode('a', {}, components as never) });

      expect(
        collectHoverChrome(inputs({ hoveredId: 'a', graph })),
      ).toMatchObject({
        usesComponentAccent: true,
      });
    },
  );

  it.each([
    ['componentVariant', { componentVariant: { coordinates: {} } }],
    ['instance', { instance: { componentSetId: 'componentVariant' } }],
  ] as const)(
    'marks a deeply nested child of a %s for the component accent',
    (_family, components) => {
      const root = makeNode('root', {}, components as never);
      const middle = { ...makeNode('middle'), parentId: root.id };
      const leaf = { ...makeNode('leaf'), parentId: middle.id };
      const graph = makeGraph({ root, middle, leaf });

      expect(
        collectHoverChrome(inputs({ hoveredId: leaf.id, graph })),
      ).toMatchObject({
        usesComponentAccent: true,
      });
    },
  );

  it('converts the hovered node rotation from engine degrees to wire radians', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 60, height: 30, rotation: 45 }),
    });
    const box = collectHoverChrome(inputs({ hoveredId: 'a', graph }));
    expect(box).not.toBeNull();
    // The engine speaks degrees; the chrome wire + Rust paint pass consume radians.
    expect(box!.rotation).toBeCloseTo(Math.PI / 4, 6);
  });

  /**
   * A hovered node the model sheared is a parallelogram, and its outline has to
   * hug it — the same reason the selection record carries a shear. Rotation and
   * shear differ in magnitude and sign so a producer sending one twice reads
   * back wrong.
   */
  it('converts the hovered node shear to wire radians alongside its rotation', () => {
    const graph = makeGraph({
      a: makeNode('a', {
        x: 0,
        y: 0,
        width: 60,
        height: 30,
        rotation: 30,
        skew: -18,
      }),
    });
    const box = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;
    expect(box.rotation).toBeCloseTo((30 * Math.PI) / 180, 9);
    expect(box.skew).toBeCloseTo((-18 * Math.PI) / 180, 9);
  });

  it('keeps a nested skewed and mirrored hover outline on all four world corners', () => {
    const parent = makeNode('parent', {
      x: 100,
      y: 60,
      width: 300,
      height: 200,
      rotation: 20,
      skew: 35,
    });
    const child = {
      ...makeNode('child', {
        x: 40,
        y: 30,
        width: 120,
        height: 80,
        rotation: -15,
        skew: -20,
        flipHorizontal: true,
      }),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child });
    const worldTransformCache = new WorldTransformCache();

    const box = collectHoverChrome(
      inputs({ hoveredId: child.id, graph, worldTransformCache }),
    );
    const expected = getNodeWorldCorners(graph, child.id)!;

    expect(box).not.toBeNull();
    expect(maxCornerDrift(hoverCorners(box!), expected)).toBeLessThan(1e-9);

    // The former projected-world-transform + local-size box missed these
    // nested affine corners by more than 9 px on this fixture.
    const projected = worldTransformCache.get(graph, child.id);
    const legacyCorners = getRotatedCornersWorld(
      projected.x,
      projected.y,
      child.components.transform.width,
      child.components.transform.height,
      projected.rotation,
      projected.skew,
    );
    expect(maxCornerDrift(legacyCorners, expected)).toBeGreaterThan(9);
  });

  it('returns null when the hovered node is also selected (selection box wins)', () => {
    const graph = makeGraph({ a: makeNode('a') });
    const box = collectHoverChrome(
      inputs({ hoveredId: 'a', selectedIds: new Set(['a']), graph }),
    );
    expect(box).toBeNull();
  });

  it('returns null when the active tool is not move', () => {
    const graph = makeGraph({ a: makeNode('a') });
    const box = collectHoverChrome(
      inputs({ hoveredId: 'a', tool: 'rectangle', graph }),
    );
    expect(box).toBeNull();
  });

  it('returns null when the hovered id has no node in the graph', () => {
    const box = collectHoverChrome(
      inputs({ hoveredId: 'ghost', graph: makeGraph({}) }),
    );
    expect(box).toBeNull();
  });
});
