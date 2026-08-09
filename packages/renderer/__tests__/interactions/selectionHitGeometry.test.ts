import { describe, it, expect } from 'vitest';
import {
  getRotatedCornersWorld,
  mapAffinePoint,
  transformAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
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
      scopes: [],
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
    // A zero-extent box is dropped from the DRAWABLE geometry, but the scope it
    // came from is still what the gesture would be measured against — there is
    // simply nothing to grab on it.
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    expect({ handles: geom.handles, corners: geom.corners }).toEqual({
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

  it('uses the affine box centre for rotated corner directions', () => {
    const box = { x: 10, y: 20, width: 100, height: 50, rotation: 30, skew: -18 };
    const graph = makeGraph({ a: makeNode('a', box) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    const centre = mapAffinePoint(transformAffine(box), {
      x: box.width / 2,
      y: box.height / 2,
    });
    const corners = getRotatedCornersWorld(
      box.x,
      box.y,
      box.width,
      box.height,
      box.rotation,
      box.skew,
    );

    for (const [got, point] of geom.corners.map((corner, index) => [corner, corners[index]!] as const)) {
      const dx = point.x - centre.x;
      const dy = point.y - centre.y;
      const length = Math.hypot(dx, dy);
      expect(got.pos.x).toBeCloseTo(point.x, 9);
      expect(got.pos.y).toBeCloseTo(point.y, 9);
      expect(got.outX).toBeCloseTo(dx / length, 9);
      expect(got.outY).toBeCloseTo(dy / length, 9);
    }
  });

  it('emits one box of 8 handles for a single-parent multi-selection', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 100, height: 50 }),
      b: makeNode('b', { x: 200, y: 100, width: 100, height: 50 }),
    });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a', 'b'])));
    expect(geom.handles).toHaveLength(8);
    // Both share a parent, so they are ONE scope: its box is (0,0)..(300,150).
    const nw = geom.handles.find((h) => h.position === 'nw')!;
    expect(nw.screenX).toBeCloseTo(0);
    expect(nw.screenY).toBeCloseTo(0);
    const se = geom.handles.find((h) => h.position === 'se')!;
    expect(se.screenX).toBeCloseTo(300);
    expect(se.screenY).toBeCloseTo(150);
  });

  /**
   * MEASURED (probe R5): one box per scope. A selection across two frames
   * therefore advertises TWO grabbable boxes — sixteen handles and eight rotate
   * corners — and every one of them says which box it belongs to, because a
   * rotation is measured about the centre of the box whose control was grabbed.
   *
   * The frames sit at different offsets and the members are different sizes, so
   * a single hull box would put its handles somewhere neither of these is.
   */
  it('advertises one handle set per scope, each tagged with its box', () => {
    const graph = makeGraph({
      f1: makeNode('f1', { x: 500, y: 300, width: 2000, height: 2000 }, 'frame'),
      f2: makeNode('f2', { x: 1000, y: 700, width: 2000, height: 2000 }, 'frame'),
      a: { ...makeNode('a', { x: 100, y: 100, width: 100, height: 100 }), parentId: 'f1' },
      d: { ...makeNode('d', { x: 150, y: 150, width: 200, height: 100 }), parentId: 'f2' },
    });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a', 'd'])));

    expect(geom.scopes.map((s) => s.scope.parentId)).toEqual(['f1', 'f2']);
    expect(geom.handles).toHaveLength(16);
    expect(geom.corners).toHaveLength(8);

    // Each box's east handle sits on ITS OWN east edge, and reports its index.
    const east = geom.handles.filter((h) => h.position === 'e');
    expect(east.map((h) => ({ scopeIndex: h.scopeIndex, screenX: h.screenX }))).toEqual([
      { scopeIndex: 0, screenX: 700 },
      { scopeIndex: 1, screenX: 1350 },
    ]);

    // Grabbing the second box's east handle reports the second scope — that
    // index is what the gesture measures its pivot from.
    expect(hitTestHandles(1350, 900, geom)).toEqual({
      type: 'handle',
      position: 'e',
      scopeIndex: 1,
    });
  });
});

describe('buildSelectionHitGeometry → hitTestHandles (render-agnostic handle grab)', () => {
  it('hits the resize handle under a screen point on a selection handle', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    // Click dead-on the nw handle (10, 20).
    expect(hitTestHandles(10, 20, geom)).toEqual({
      type: 'handle',
      position: 'nw',
      scopeIndex: 0,
    });
  });

  it('returns null in the selection interior (no handle, no rotate arc)', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }) });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    // Dead center of the box (60, 45) — far from any handle/corner.
    expect(hitTestHandles(60, 45, geom)).toBeNull();
  });
});
