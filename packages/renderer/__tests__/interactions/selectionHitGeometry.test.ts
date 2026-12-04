import { describe, it, expect } from 'vitest';
import {
  getRotatedCornersWorld,
  mapAffinePoint,
  transformAffine,
} from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import {
  buildSelectionHitGeometry,
  buildSelectionSummaryHitGeometry,
} from '../../src/interactions/helpers/selectionHitGeometry';
import { ALL_HANDLES_MASK } from '../../src/rendering/helpers/selectionGeometry';
import { hitTestHandles } from '../../src/interactions/helpers/chromeHitTest';
import { inputs, makeGraph, makeNode } from './_selectionHitGeometryFixtures';

describe('buildSelectionHitGeometry', () => {
  it('keeps corner targets when zoom hides their overlapping squares', () => {
    const graph = makeGraph({ a: makeNode('a', { width: 16, height: 40 }) });
    const base = inputs(graph, new Set(['a']));
    const touching = buildSelectionHitGeometry({
      ...base,
      viewport: { x: 500, y: -200, scale: 0.5 },
    });
    const overlapping = buildSelectionHitGeometry({
      ...base,
      viewport: { x: 500, y: -200, scale: 0.49 },
    });
    expect(touching.handles).toHaveLength(8);
    expect(overlapping.handles.map(({ position }) => position)).toEqual(
      touching.handles.map(({ position }) => position),
    );
    expect(overlapping.corners).toHaveLength(4);
  });

  it('returns empty geometry when nothing is selected', () => {
    const graph = makeGraph({ a: makeNode('a') });
    expect(buildSelectionHitGeometry(inputs(graph, new Set()))).toEqual({
      outline: null,
      handles: [],
      corners: [],
      scopes: [],
    });
  });

  it('emits 8 handles + 4 corners for a single unrotated node (identity viewport)', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }),
    });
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
    const box = {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 30,
      skew: -18,
    };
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
    expect(
      Math.hypot(
        plainSw.screenX - shearedSw.screenX,
        plainSw.screenY - shearedSw.screenY,
      ),
    ).toBeGreaterThan(1);
  });

  it('uses the affine box centre for rotated corner directions', () => {
    const box = {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 30,
      skew: -18,
    };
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

    for (const [got, point] of geom.corners.map(
      (corner, index) => [corner, corners[index]!] as const,
    )) {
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

  it('advertises one shared handle set across parent scopes', () => {
    const graph = makeGraph({
      f1: makeNode(
        'f1',
        { x: 500, y: 300, width: 2000, height: 2000 },
        'frame',
      ),
      f2: makeNode(
        'f2',
        { x: 1000, y: 700, width: 2000, height: 2000 },
        'frame',
      ),
      a: {
        ...makeNode('a', { x: 100, y: 100, width: 100, height: 100 }),
        parentId: 'f1',
      },
      d: {
        ...makeNode('d', { x: 150, y: 150, width: 200, height: 100 }),
        parentId: 'f2',
      },
    });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a', 'd'])));

    expect(geom.scopes.map((s) => s.scope.parentId)).toEqual(['f1', 'f2']);
    expect(geom.handles).toHaveLength(8);
    expect(geom.corners).toHaveLength(4);

    // The shared east handle sits on the whole selection hull.
    const east = geom.handles.filter((h) => h.position === 'e');
    expect(
      east.map((h) => ({ scopeIndex: h.scopeIndex, screenX: h.screenX })),
    ).toEqual([{ scopeIndex: 0, screenX: 1350 }]);

    // The gesture uses the shared box and pivot at index zero.
    expect(hitTestHandles(1350, 675, geom)).toEqual({
      type: 'handle',
      position: 'e',
      scopeIndex: 0,
    });
  });
});

describe('buildSelectionHitGeometry → hitTestHandles (render-agnostic handle grab)', () => {
  it('hits the resize handle under a screen point on a selection handle', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }),
    });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    // Click dead-on the nw handle (10, 20).
    expect(hitTestHandles(10, 20, geom)).toEqual({
      type: 'handle',
      position: 'nw',
      scopeIndex: 0,
    });
  });

  it('returns null in the selection interior (no handle, no rotate arc)', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }),
    });
    const geom = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    // Dead center of the box (60, 45) — far from any handle/corner.
    expect(hitTestHandles(60, 45, geom)).toBeNull();
  });
});

describe('linear segment controls', () => {
  it.each(['line', 'arrow'])(
    'offers only the two directed endpoints and rotation for one %s',
    (type) => {
      const node = makeNode(
        'a',
        { x: 10, y: 20, width: 100, height: 40 },
        type,
      );
      node.components.points = {
        points: [
          [0, 20],
          [100, 20],
        ],
      };
      const graph = makeGraph({ a: node });
      const geometry = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
      expect(hitTestHandles(10, 40, geometry)).toEqual({
        type: 'endpoint',
        index: 0,
        scopeIndex: 0,
      });
      expect(hitTestHandles(110, 40, geometry)).toEqual({
        type: 'endpoint',
        index: 1,
        scopeIndex: 0,
      });
      expect(hitTestHandles(60, 20, geometry)).toBeNull();
      expect(hitTestHandles(60, 60, geometry)).toBeNull();
      expect(hitTestHandles(60, 40, geometry)).toBeNull();
      expect(hitTestHandles(126, 46, geometry)).toEqual({
        type: 'rotate',
        position: 'ne',
        scopeIndex: 0,
      });
      expect(geometry.scopes[0]!.box.height).toBe(0);
    },
  );
});

describe('selection edge resize', () => {
  it.each([
    { height: 8, resizeInset: null, moveInset: 0.1 },
    { height: 20, resizeInset: null, moveInset: 0.1 },
    { height: 24, resizeInset: 2, moveInset: 2.01 },
    { height: 32, resizeInset: 6, moveInset: 6.01 },
    { height: 100, resizeInset: 6, moveInset: 6.01 },
  ])(
    'reserves screen space for moving a $height px selection',
    ({ height, resizeInset, moveInset }) => {
      const graph = makeGraph({
        a: makeNode('a', { x: 0, y: 0, width: 200, height }),
      });
      const geometry = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
      expect(hitTestHandles(50, moveInset, geometry)).toBeNull();
      if (resizeInset !== null) {
        expect(hitTestHandles(50, resizeInset, geometry)).toEqual({
          type: 'handle',
          position: 'n',
          scopeIndex: 0,
        });
      }
    },
  );

  it('keeps affine handle boundaries consistent between summary and scene geometry', () => {
    const box = {
      x: 10,
      y: 20,
      width: 160,
      height: 1380,
      rotation: 2,
      skew: 60,
    };
    const graph = makeGraph({ a: makeNode('a', box) });
    const viewport = { x: 53, y: -17, scale: 0.1 };
    const geometry = buildSelectionHitGeometry({
      ...inputs(graph, new Set(['a'])),
      viewport,
    });
    const summaryGeometry = buildSelectionSummaryHitGeometry(
      {
        box,
        resize: { enabled: true, visible: true, handleMask: ALL_HANDLES_MASK },
        rotation: { enabled: true, visible: true },
      },
      viewport,
    );
    for (const handle of geometry.handles) {
      expect(
        hitTestHandles(handle.screenX, handle.screenY, summaryGeometry),
      ).toEqual({
        type: 'handle',
        position: handle.position,
        scopeIndex: 0,
      });
    }
  });

  it.each([
    {
      width: 2,
      height: 957,
      corners: [
        { x: -1, y: 5, position: 'nw' },
        { x: 7.26, y: 5, position: 'ne' },
      ],
    },
    {
      width: 957,
      height: 2,
      corners: [
        { x: 5, y: -1, position: 'nw' },
        { x: 5, y: 7.26, position: 'sw' },
      ],
    },
  ])(
    'keeps corner resizing on a $width × $height selection with hidden corner squares',
    ({ width, height, corners }) => {
      // A 2px rectangle at 313% is only 6.26 screen pixels across. Its
      // corner squares are hidden, but the corners must remain grabbable.
      const box = { x: 0, y: 0, width, height, rotation: 0, skew: 0 };
      const graph = makeGraph({ a: makeNode('a', box) });
      const viewport = { x: 0, y: 0, scale: 3.13 };
      const geometry = buildSelectionHitGeometry({
        ...inputs(graph, new Set(['a'])),
        viewport,
      });
      const summaryGeometry = buildSelectionSummaryHitGeometry(
        {
          box,
          resize: {
            enabled: true,
            visible: true,
            handleMask: ALL_HANDLES_MASK,
          },
          rotation: { enabled: true, visible: true },
        },
        viewport,
      );
      for (const path of [geometry, summaryGeometry]) {
        for (const { x, y, position } of corners) {
          expect(hitTestHandles(x, y, path)).toEqual({
            type: 'handle',
            position,
            scopeIndex: 0,
          });
        }
      }
    },
  );

  it.each([
    { width: 120, height: 1000, x: 6, y: -1, position: 'n' },
    { width: 20, height: 1000, x: 1, y: -1, position: 'n' },
    { width: 1000, height: 120, x: 101, y: 6, position: 'e' },
    { width: 1000, height: 20, x: 101, y: 1, position: 'e' },
  ])(
    'keeps the $position midpoint reachable between nearby corner targets at low zoom',
    ({ width, height, x, y, position }) => {
      const graph = makeGraph({
        a: makeNode('a', { x: 0, y: 0, width, height }),
      });
      const geometry = buildSelectionHitGeometry({
        ...inputs(graph, new Set(['a'])),
        viewport: { x: 0, y: 0, scale: 0.1 },
      });
      expect(
        geometry.handles.some((handle) => handle.position === position),
      ).toBe(true);
      expect(hitTestHandles(x, y, geometry)).toEqual({
        type: 'handle',
        position,
        scopeIndex: 0,
      });
    },
  );

  it('leaves a zoomed-out thin selection interior free to move and resizes only outside it', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 1000, height: 20 }),
    });
    const geometry = buildSelectionHitGeometry({
      ...inputs(graph, new Set(['a'])),
      viewport: { x: 0, y: 0, scale: 0.1 },
    });
    // On screen the bar is 100×2 px: its center must remain a move surface.
    expect(hitTestHandles(50, 1, geometry)).toBeNull();
    expect(hitTestHandles(50, -10, geometry)).toEqual({
      type: 'handle',
      position: 'n',
      scopeIndex: 0,
    });
    expect(hitTestHandles(50, 12, geometry)).toEqual({
      type: 'handle',
      position: 's',
      scopeIndex: 0,
    });
    expect(hitTestHandles(50, -10.01, geometry)).toBeNull();
    expect(hitTestHandles(50, 12.01, geometry)).toBeNull();
  });

  it('resizes along the full selection edges and extends their outside hit bands', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }),
    });
    const geometry = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    for (const [x, y, position] of [
      [30, 20, 'n'],
      [110, 33, 'e'],
      [85, 70, 's'],
      [10, 55, 'w'],
      [30, 15, 'n'],
      [115, 33, 'e'],
    ] as const) {
      expect(hitTestHandles(x, y, geometry), `at (${x}, ${y})`).toEqual({
        type: 'handle',
        position,
        scopeIndex: 0,
      });
    }
  });

  it('chooses the nearest control when enlarged resize targets overlap', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 12, height: 40 }),
    });
    const geometry = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    for (const [x, position] of [
      [1, 'nw'],
      [5, 'n'],
      [7, 'n'],
      [11, 'ne'],
    ] as const) {
      expect(hitTestHandles(x, -1, geometry)).toEqual({
        type: 'handle',
        position,
        scopeIndex: 0,
      });
    }
  });

  it('keeps corner targets reachable beside full-edge resize bands', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }),
    });
    const geometry = buildSelectionHitGeometry(inputs(graph, new Set(['a'])));
    expect(hitTestHandles(113, 18, geometry)).toEqual({
      type: 'handle',
      position: 'ne',
      scopeIndex: 0,
    });
    expect(hitTestHandles(107, 22, geometry)).toEqual({
      type: 'handle',
      position: 'ne',
      scopeIndex: 0,
    });
    expect(hitTestHandles(30, 9.99, geometry)).toBeNull();
    expect(hitTestHandles(60, 45, geometry)).toBeNull();
  });

  it('projects the entire edge through rotation and zoom', () => {
    // Quarter-turn around (60,45): local top spans world (85,-5)..(85,95).
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50, rotation: 90 }),
    });
    const geometry = buildSelectionHitGeometry({
      ...inputs(graph, new Set(['a'])),
      viewport: { x: 5, y: 7, scale: 2 },
    });
    expect(hitTestHandles(175, 37, geometry)).toEqual({
      type: 'handle',
      position: 'n',
      scopeIndex: 0,
    });
    expect(hitTestHandles(169, 37, geometry)).toEqual({
      type: 'handle',
      position: 'n',
      scopeIndex: 0,
    });
    expect(hitTestHandles(168.99, 37, geometry)).toBeNull();
    expect(hitTestHandles(185, 37, geometry)).toEqual({
      type: 'handle',
      position: 'n',
      scopeIndex: 0,
    });
    expect(hitTestHandles(185.01, 37, geometry)).toBeNull();
  });

  it('honors the text width-only resize capability along the entire side', () => {
    const node = makeNode(
      't',
      { x: 10, y: 20, width: 100, height: 100 },
      'text',
    );
    node.components.text = {
      autoResize: 'auto-width',
    } as BaseNode['components']['text'];
    const graph = makeGraph({ t: node });
    const geometry = buildSelectionHitGeometry(inputs(graph, new Set(['t'])));
    expect(hitTestHandles(110, 40, geometry)).toEqual({
      type: 'handle',
      position: 'e',
      scopeIndex: 0,
    });
    expect(hitTestHandles(35, 20, geometry)).toBeNull();
  });
});
