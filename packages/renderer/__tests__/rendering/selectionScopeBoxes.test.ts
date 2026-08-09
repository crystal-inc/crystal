/**
 * `selectionScopeBoxes` — the ONE derivation of the boxes the selection chrome
 * draws and the transform handles ride.
 *
 * The rules under test, all of them measured:
 *
 *  - the number of boxes equals the number of SCOPES (probe R5), so a selection
 *    reaching into two frames gets two;
 *  - a box turns with its content only when the selection is exactly ONE
 *    element — from two upward every box is axis-aligned, even when its members
 *    share a rotation, and even when a scope happens to hold one member;
 *  - the single-element box is that element's OWN box, shear included, because
 *    a node the model sheared is a parallelogram.
 *
 * FIXTURES defeat the traps that make a passing test meaningless: nothing sits
 * at 0° (where an oriented box cannot be told from an axis-aligned one) or at
 * 45° (where a sign error lands on the right answer), the two-scope layouts are
 * lopsided rather than symmetric, and the frames sit at different offsets so a
 * box measured in the wrong parent's space lands hundreds of units away.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  WorldTransformCache,
  getRotatedCornersWorld,
  mapAffinePoint,
  transformAffine,
} from '@repo/engine/geometry';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import {
  hitTestSelectionScopeBoxes,
  selectionScopeBoxes,
} from '../../src/rendering/helpers/selectionScopeBoxes';
import { selectionBoxPlacement } from '../../src/interactions/selectionBoxPlacement';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
  readonly skew?: number;
  readonly flipHorizontal?: boolean;
}

function addRect(graph: Graph, id: string, box: Box, parentId?: string): void {
  graph.addNode(
    {
      ...createNode('rect', {
        transform: {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          rotation: box.rotation ?? 0,
          ...(box.skew !== undefined && { skew: box.skew }),
          ...(box.flipHorizontal !== undefined && { flipHorizontal: box.flipHorizontal }),
        },
      }),
      id,
    },
    parentId,
  );
}

function addFrame(graph: Graph, id: string, box: Box, parentId?: string): void {
  graph.addNode({
    ...createNode('frame', {
      transform: { x: box.x, y: box.y, width: box.width, height: box.height, rotation: 0 },
    }),
    id,
  }, parentId);
}

function boxes(graph: Graph, ids: string[]) {
  return selectionScopeBoxes({
    selectedIds: new Set(ids),
    graph,
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
  });
}

describe('selectionScopeBoxes', () => {
  it('gives an empty selection no boxes', () => {
    expect(boxes(createStandaloneSceneGraph(), [])).toEqual([]);
  });

  it('drops the whole scope when finite member coordinates overflow the published box', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'left', {
      x: -Number.MAX_VALUE,
      y: 0,
      width: 0,
      height: 10,
    });
    addRect(graph, 'right', {
      x: Number.MAX_VALUE,
      y: 0,
      width: 0,
      height: 10,
    });

    expect(boxes(graph, ['left', 'right'])).toEqual([]);
  });

  it('drops a single transformed box when finite origin and size overflow its centre', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', {
      x: Number.MAX_VALUE,
      y: 0,
      width: Number.MAX_VALUE,
      height: 10,
      rotation: 17,
      skew: -18,
    });

    expect(boxes(graph, ['a'])).toEqual([]);
  });

  it('drops a scope whose finite parent chain overflows its world affine', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'outer', {
      x: Number.MAX_VALUE,
      y: 0,
      width: 10,
      height: 10,
    });
    addFrame(graph, 'inner', {
      x: Number.MAX_VALUE,
      y: 0,
      width: 10,
      height: 10,
    }, 'outer');
    addRect(graph, 'a', { x: 0, y: 0, width: 10, height: 10 }, 'inner');

    expect(boxes(graph, ['a'])).toEqual([]);
  });

  it('property: every published affine-box cell is finite for finite member transforms', () => {
    const extreme = fc.constantFrom(
      -Number.MAX_VALUE,
      -Number.MAX_VALUE / 2,
      -1,
      0,
      1,
      Number.MAX_VALUE / 2,
      Number.MAX_VALUE,
    );

    fc.assert(
      fc.property(extreme, extreme, (leftX, rightX) => {
        const graph = createStandaloneSceneGraph();
        addRect(graph, 'left', { x: leftX, y: -17, width: 0, height: 10 });
        addRect(graph, 'right', { x: rightX, y: 23, width: 0, height: 10 });

        for (const { box } of boxes(graph, ['left', 'right'])) {
          expect([
            box.x,
            box.y,
            box.width,
            box.height,
            box.rotation,
            box.skew,
          ].every(Number.isFinite)).toBe(true);
        }
      }),
    );
  });

  it.each([
    ['zero-width', { x: 10, y: 20, width: 0, height: 50, rotation: 0 }],
    ['mirrored', { x: 10, y: 20, width: 100, height: 50, rotation: 17, flipHorizontal: true }],
    ['sheared', { x: 10, y: 20, width: 100, height: 50, rotation: 17, skew: -18 }],
  ] as const)('keeps a normal finite %s box published', (_name, box) => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', box);

    const result = boxes(graph, ['a']);
    expect(result).toHaveLength(1);
    expect(Object.values(result[0]!.box).every(Number.isFinite)).toBe(true);
  });

  it.each([
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
  ] as const)('drops a live box when its %s input is non-finite', (field) => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 17,
      skew: -18,
    });
    const transform = {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 17,
      skew: -18,
      [field]: Number.POSITIVE_INFINITY,
    };
    const presence = {
      getLocalPresence: () => ({
        gestureId: 'non-finite-preview',
        kind: 'resize' as const,
        nodeIds: ['a'],
        overrides: new Map([['a', { transform }]]),
      }),
      getRemotePresences: () => new Map(),
      setLocalPresence: () => {},
      subscribe: () => () => {},
    } as unknown as PresenceProvider;

    expect(selectionScopeBoxes({
      selectedIds: new Set(['a']),
      graph,
      presence,
      worldTransformCache: new WorldTransformCache(),
    })).toEqual([]);
  });

  /**
   * The single-element box IS the element: same origin, same size, same angles.
   * The element is turned AND sheared, so a derivation that bounded the
   * parallelogram instead of following it would report a bigger, unsheared box.
   */
  it('gives one element its own turned and sheared box', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 10, y: 20, width: 100, height: 50, rotation: 30, skew: -18 });

    const [only, ...rest] = boxes(graph, ['a']);
    expect(rest).toEqual([]);
    expect(only!.box.x).toBeCloseTo(10, 9);
    expect(only!.box.y).toBeCloseTo(20, 9);
    expect(only!.box.width).toBeCloseTo(100, 9);
    expect(only!.box.height).toBeCloseTo(50, 9);
    expect(only!.box.rotation).toBeCloseTo(30, 9);
    expect(only!.box.skew).toBeCloseTo(-18, 9);
  });

  /**
   * Two members under ONE parent are one scope — one box — and it is the
   * axis-aligned union of their turned corners even though they share a
   * rotation. Hand-derived from the audit's lopsided pair (a square and a bar,
   * both at 30°).
   */
  it('gives two members of one parent a single axis-aligned box', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', { x: 500, y: 300, width: 2000, height: 2000 });
    addRect(graph, 'square', { x: 0, y: 0, width: 100, height: 100, rotation: 30 }, 'f');
    addRect(graph, 'bar', { x: 100, y: 0, width: 20, height: 300, rotation: 30 }, 'f');

    const result = boxes(graph, ['square', 'bar']);
    expect(result).toHaveLength(1);
    const { box } = result[0]!;
    // Axis-aligned even though both members are at 30°.
    expect(box.rotation).toBe(0);
    expect(box.skew).toBe(0);
    // The union in the frame's space, lifted by the frame's world offset.
    expect(box.x).toBeCloseTo(500 - 18.301270, 4);
    expect(box.y).toBeCloseTo(300 - 18.301270, 4);
    expect(box.width).toBeCloseTo(211.961524, 4);
    expect(box.height).toBeCloseTo(303.205081, 4);
  });

  it('places a published world box into its turned scope parent without remeasuring members', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', { x: 500, y: 300, width: 2000, height: 2000 });
    graph.updateComponent('f', 'transform', { rotation: 37, skew: -14 });
    addRect(graph, 'wide', { x: 100, y: 80, width: 260, height: 70 }, 'f');
    addRect(graph, 'tall', { x: 340, y: 170, width: 45, height: 210 }, 'f');

    const entry = boxes(graph, ['wide', 'tall'])[0]!;
    const placement = selectionBoxPlacement(entry)!;
    const expected = getRotatedCornersWorld(
      entry.box.x,
      entry.box.y,
      entry.box.width,
      entry.box.height,
      entry.box.rotation,
      entry.box.skew,
    );
    const actual = [
      { x: 0, y: 0 },
      { x: placement.box.width, y: 0 },
      { x: placement.box.width, y: placement.box.height },
      { x: 0, y: placement.box.height },
    ].map((corner) => mapAffinePoint(
      entry.scope.parentWorld,
      mapAffinePoint(placement.box.boxToParent, corner),
    ));

    for (let i = 0; i < 4; i++) {
      expect(actual[i]!.x).toBeCloseTo(expected[i]!.x, 8);
      expect(actual[i]!.y).toBeCloseTo(expected[i]!.y, 8);
    }
  });

  it('rejects a finite parent/box pair whose box-to-parent matrix overflows', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 0, y: 0, width: 10, height: 10 });
    const entry = boxes(graph, ['a'])[0]!;
    const overflow = {
      scope: {
        ...entry.scope,
        parentWorld: { ...entry.scope.parentWorld, tx: -Number.MAX_VALUE },
      },
      box: { ...entry.box, x: Number.MAX_VALUE },
    };

    expect(selectionBoxPlacement(overflow)).toBeNull();
  });

  /**
   * THE MEASURED RULE (probe R5): a selection across two frames draws TWO boxes,
   * one per scope — not one hull over both. The frames are at different offsets
   * and the members are different sizes, so a hull would be a single box wider
   * than either of these and centred between them.
   */
  it('gives a two-parent selection one box per scope, never a hull over both', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300, width: 2000, height: 2000 });
    addFrame(graph, 'f2', { x: 1000, y: 700, width: 2000, height: 2000 });
    addRect(graph, 'a', { x: 100, y: 100, width: 100, height: 100 }, 'f1');
    addRect(graph, 'd', { x: 150, y: 150, width: 200, height: 100 }, 'f2');

    const result = boxes(graph, ['a', 'd']);
    expect(result).toHaveLength(2);
    expect(result.map((s) => s.scope.parentId)).toEqual(['f1', 'f2']);
    expect(result.map((s) => ({ ...s.box }))).toEqual([
      { x: 600, y: 400, width: 100, height: 100, rotation: 0, skew: 0 },
      { x: 1150, y: 850, width: 200, height: 100, rotation: 0, skew: 0 },
    ]);
  });

  /**
   * A scope of one member inside a MULTI-element selection is still drawn
   * axis-aligned: the rule is about the selection's cardinality, not the
   * scope's. Both members are turned by the same angle, so an oriented reading
   * would give each of them its own tight 100×100 / 200×100 box instead of the
   * wider AABB.
   */
  it('does not turn a one-member scope inside a two-element selection', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300, width: 2000, height: 2000 });
    addFrame(graph, 'f2', { x: 1000, y: 700, width: 2000, height: 2000 });
    addRect(graph, 'a', { x: 100, y: 100, width: 100, height: 100, rotation: 30 }, 'f1');
    addRect(graph, 'd', { x: 150, y: 150, width: 200, height: 100, rotation: 30 }, 'f2');

    const result = boxes(graph, ['a', 'd']);
    expect(result).toHaveLength(2);
    for (const { box } of result) {
      expect(box.rotation).toBe(0);
      expect(box.skew).toBe(0);
    }
    // 100×100 at 30° bounds to ±(50cos30 + 50sin30) = 136.602540 on both axes.
    expect(result[0]!.box.width).toBeCloseTo(136.602540, 4);
    // 200×100 at 30° bounds to ±(100cos30 + 50sin30) on x.
    expect(result[1]!.box.width).toBeCloseTo(223.205081, 4);
  });

  /**
   * The box is a real parallelogram, not four numbers that happen to round
   * right: its corners must be the corners the engine's own projection reports
   * for it. Pinned against a SHEARED single element, the only case where a box
   * carries two angles.
   */
  it('reports a box whose corners are the element own corners', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: -40, y: 15, width: 120, height: 70, rotation: 33, skew: -21 });

    const { box } = boxes(graph, ['a'])[0]!;
    const got = getRotatedCornersWorld(
      box.x,
      box.y,
      box.width,
      box.height,
      box.rotation,
      box.skew,
    );
    const want = getRotatedCornersWorld(-40, 15, 120, 70, 33, -21);
    for (let i = 0; i < 4; i++) {
      expect(got[i]!.x).toBeCloseTo(want[i]!.x, 6);
      expect(got[i]!.y).toBeCloseTo(want[i]!.y, 6);
    }
  });

  /**
   * The box follows the LIVE transform, not the committed one: a rotation
   * gesture writes its preview to presence, and a box measured against the
   * committed angle would sit still for the whole drag.
   */
  it('measures the box from the presence override while a gesture runs', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 10, y: 20, width: 100, height: 50, rotation: 0 });

    const presence = {
      getLocalPresence: () => ({
        gestureId: 'g1',
        kind: 'rotate' as const,
        nodeIds: ['a'],
        overrides: new Map([
          ['a', { transform: { x: 10, y: 20, width: 100, height: 50, rotation: 40 } }],
        ]),
      }),
      getRemotePresences: () => new Map(),
      setLocalPresence: () => {},
      subscribe: () => () => {},
    } as unknown as PresenceProvider;

    const [only] = selectionScopeBoxes({
      selectedIds: new Set(['a']),
      graph,
      presence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(only!.box.rotation).toBeCloseTo(40, 9);
  });

  it('maps world points through the turned and sheared box frame before hit-testing', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', {
      x: 240,
      y: -130,
      width: 120,
      height: 70,
      rotation: 33,
      skew: -21,
    });
    const scopes = boxes(graph, ['a']);
    const box = scopes[0]!.box;

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 120 }),
        fc.integer({ min: 0, max: 70 }),
        (x, y) => {
          const worldPoint = mapAffinePoint(transformAffine(box), { x, y });
          expect(hitTestSelectionScopeBoxes(worldPoint, scopes)).toBe(0);
        },
      ),
    );
  });

  it('overlapping scope boxes retain first-hit semantics', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 40, y: 60, width: 120, height: 70, rotation: 17, skew: 9 });
    const scopes = boxes(graph, ['a']);
    const worldCentre = mapAffinePoint(transformAffine(scopes[0]!.box), { x: 60, y: 35 });

    expect(hitTestSelectionScopeBoxes(worldCentre, [scopes[0]!, scopes[0]!])).toBe(0);
  });
});
