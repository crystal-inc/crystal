import { describe, it, expect } from 'vitest';
import { getRotatedCornersWorld, WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { hitTestHandles } from '../../src/interactions/helpers/chromeHitTest';

function makeNode(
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
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  } as unknown as BaseNode;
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

const vp = { x: 0, y: 0, scale: 1 };

function inputs(graph: SceneGraphLike, selectedIds: Set<string>) {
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

describe('buildSelectionHitGeometry', () => {
  it('returns empty geometry when nothing is selected', () => {
    const graph = makeGraph({ a: makeNode('a') });
    expect(buildSelectionHitGeometry(inputs(graph, new Set()))).toEqual({
      handles: [],
      corners: [],
    });
  });

  it('emits 8 handles + 4 corners for a single unrotated node (identity viewport)', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    expect(geom.handles).toHaveLength(8);
    expect(geom.corners).toHaveLength(4);
    // nw handle sits at the box's top-left screen point (10, 20) at scale 1.
    const nw = geom.handles.find((h) => h.position === 'nw')!;
    expect(nw.screenX).toBeCloseTo(10);
    expect(nw.screenY).toBeCloseTo(20);
    // se handle at the bottom-right (110, 70).
    const se = geom.handles.find((h) => h.position === 'se')!;
    expect(se.screenX).toBeCloseTo(110);
    expect(se.screenY).toBeCloseTo(70);
  });

  it('skips zero-dimension single selections (no draggable surface)', () => {
    const graph = makeGraph({ a: makeNode('a', { width: 0, height: 50 }) });
    expect(buildSelectionHitGeometry(inputs(graph, new Set(['a'])))).toEqual({
      handles: [],
      corners: [],
    });
  });

  /**
   * A node the model SHEARED is a parallelogram, and its handles have to ride
   * that shape — otherwise the user grabs where nothing is drawn, and the
   * accessibility mirror (which projects the shear) certifies positions the
   * canvas never painted.
   *
   * The oracle is the engine's own corner projection, so this pins the two to
   * each other rather than restating the shear convention a second time.
   * Angles are 30° / −18°: neither 0 (where a shear is invisible) nor 45°
   * (where a sign error lands on the right answer), and `width != height` so a
   * transposed axis cannot pass either.
   */
  it('rides the parallelogram of a sheared node, not a rotated rectangle', () => {
    const box = { x: 10, y: 20, width: 100, height: 50, rotation: 30, skew: -18 };
    const graph = makeGraph({ a: makeNode('a', box) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));

    const [nw, ne, se, sw] = getRotatedCornersWorld(
      box.x,
      box.y,
      box.width,
      box.height,
      box.rotation,
      box.skew,
    );
    for (const [position, want] of [
      ['nw', nw],
      ['ne', ne],
      ['se', se],
      ['sw', sw],
    ] as const) {
      const got = geom.handles.find((h) => h.position === position)!;
      expect(got.screenX, position).toBeCloseTo(want!.x, 6);
      expect(got.screenY, position).toBeCloseTo(want!.y, 6);
    }

    // …and the case is not vacuous: an UNSHEARED node of the same size and
    // rotation puts its south-west handle somewhere else entirely.
    const plain = makeGraph({ a: makeNode('a', { ...box, skew: 0 }) });
    const plainGeom = buildSelectionHitGeometry(inputs(plain, new Set(['a'])));
    const plainSw = plainGeom.handles.find((h) => h.position === 'sw')!;
    const shearedSw = geom.handles.find((h) => h.position === 'sw')!;
    expect(Math.hypot(plainSw.screenX - shearedSw.screenX, plainSw.screenY - shearedSw.screenY))
      .toBeGreaterThan(1);
  });

  it('emits the combined-bbox 8 handles for a multi-selection', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 100, height: 50 }),
      b: makeNode('b', { x: 200, y: 100, width: 100, height: 50 }),
    });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a', 'b'])));
    expect(geom.handles).toHaveLength(8);
    // Combined bbox is (0,0)..(300,150): nw at (0,0), se at (300,150).
    const nw = geom.handles.find((h) => h.position === 'nw')!;
    expect(nw.screenX).toBeCloseTo(0);
    expect(nw.screenY).toBeCloseTo(0);
    const se = geom.handles.find((h) => h.position === 'se')!;
    expect(se.screenX).toBeCloseTo(300);
    expect(se.screenY).toBeCloseTo(150);
  });
});

describe('buildSelectionHitGeometry → hitTestHandles (render-agnostic handle grab)', () => {
  it('hits the resize handle under a screen point on a selection handle', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    // Click dead-on the nw handle (10, 20).
    expect(hitTestHandles(10, 20, geom)).toEqual({ type: 'handle', position: 'nw' });
  });

  it('returns null in the selection interior (no handle, no rotate arc)', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    // Dead center of the box (60, 45) — far from any handle/corner.
    expect(hitTestHandles(60, 45, geom)).toBeNull();
  });
});
