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
import * as Y from 'yjs';
import { SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph, withAncestorAffineScope } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  WorldTransformCache,
  concatAffine,
  getNodeWorldCorners,
  getRotatedCornersWorld,
  invertAffine,
  mapAffinePoint,
  scaleAffine,
  translateAffine,
  transformAffine,
} from '@repo/engine/geometry';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import {
  hitTestSelectionScopeBoxes,
  selectionScopeBoxes,
} from '../../src/rendering/helpers/selectionScopeBoxes';
import {
  publishedSelectionBoxPlacement,
  selectionBoxPlacement,
} from '../../src/interactions/selectionBoxPlacement';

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

function boxesWithOverrides(
  graph: Graph,
  ids: string[],
  overrides: ReadonlyMap<string, { readonly transform: Box }>,
) {
  const presence = {
    getLocalPresence: () => ({
      gestureId: 'extreme-preview',
      kind: 'resize' as const,
      nodeIds: ids,
      overrides,
    }),
    getRemotePresences: () => new Map(),
    setLocalPresence: () => {},
    subscribe: () => () => {},
  } as unknown as PresenceProvider;
  return selectionScopeBoxes({
    selectedIds: new Set(ids),
    graph,
    presence,
    worldTransformCache: new WorldTransformCache(),
  });
}

describe('selectionScopeBoxes', () => {
  it('honors an enclosing custom affine calculation and restores ordinary reads afterward', () => {
    const graph = createStandaloneSceneGraph();
    try {
      addFrame(graph, 'parent', { x: 30, y: 50, width: 400, height: 300 });
      addRect(graph, 'a', { x: 10, y: 20, width: 30, height: 30 }, 'parent');
      addRect(graph, 'b', { x: 80, y: 60, width: 40, height: 20 }, 'parent');
      const custom = withAncestorAffineScope(
        (transform) => ({ ...transformAffine(transform), tx: 999 }),
        () => boxes(graph, ['a', 'b']),
      );
      expect(custom[0]!.box).toMatchObject({ x: 1009, y: 70 });
      expect(boxes(graph, ['a', 'b'])[0]!.box).toMatchObject({ x: 40, y: 70 });
    } finally {
      graph.destroy();
    }
  });

  it('shares native ancestry when measuring a large selection and refreshes after an ancestor moves', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
    const ids: string[] = [];
    graph.batchUpdate(() => {
      let parentId: string | null = null;
      for (let depth = 0; depth < 32; depth++) {
        const frame = createNode('frame', {
          transform: { x: depth, y: depth % 3, width: 200, height: 300, rotation: depth % 7 },
        });
        frame.id = `ancestor-${depth}`;
        graph.addNode(frame, parentId);
        parentId = frame.id;
      }
      for (let index = 0; index < 200; index++) {
        const node = createNode('rect', {
          transform: { x: index * 20, y: index % 7, width: 12, height: 20, rotation: index % 11 },
        });
        node.id = `child-${index}`;
        graph.addNode(node, parentId);
        ids.push(node.id);
      }
    });
    const transaction = Object.getOwnPropertyDescriptor(doc, '_transaction')!;
    let reads = 0;
    Object.defineProperty(doc, '_transaction', {
      configurable: true,
      get: () => {
        reads++;
        return transaction.value;
      },
    });
    try {
      const first = boxes(graph, ids);
      expect(first).toHaveLength(1);
      expect(first[0]!.scope.members.map((member) => member.id)).toEqual(ids);
      expect(Object.values(first[0]!.box).every(Number.isFinite)).toBe(true);
      expect(reads).toBeLessThan(ids.length * 24);
      Object.defineProperty(doc, '_transaction', transaction);
      const ancestor = graph.getNode('ancestor-0')!;
      graph.updateComponent(ancestor.id, 'transform', {
        x: ancestor.components.transform.x + 100,
      });
      const second = boxes(graph, ids);
      expect(second[0]!.box.x).toBeCloseTo(first[0]!.box.x + 100, 8);
      expect(second[0]!.box.y).toBeCloseTo(first[0]!.box.y, 8);
    } finally {
      Object.defineProperty(doc, '_transaction', transaction);
      graph.destroy();
      doc.destroy();
    }
  });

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

  it('drops the whole scope instead of bounding only the member whose raw corners remain finite', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'overflow', { x: 0, y: 0, width: 10, height: 10 });
    addRect(graph, 'normal', {
      x: 10,
      y: 20,
      width: 40,
      height: 50,
      rotation: 0,
    });
    const overflow = {
      x: Number.MAX_VALUE,
      y: Number.MAX_VALUE,
      width: Number.MAX_VALUE,
      height: Number.MAX_VALUE,
      rotation: 90,
    };

    expect(
      boxesWithOverrides(
        graph,
        ['overflow', 'normal'],
        new Map([['overflow', { transform: overflow }]]),
      ),
    ).toEqual([]);
  });

  it('drops a lone member whose non-finite raw corners would collapse to a zero box', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 0, y: 0, width: 10, height: 10 });
    const overflow = {
      x: Number.MAX_VALUE,
      y: Number.MAX_VALUE,
      width: Number.MAX_VALUE,
      height: Number.MAX_VALUE,
      rotation: 90,
    };

    expect(
      boxesWithOverrides(
        graph,
        ['a'],
        new Map([['a', { transform: overflow }]]),
      ),
    ).toEqual([]);
  });

  it('drops a lone member whose finite raw corners overflow in the box frame', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', {
      x: -Number.MAX_VALUE,
      y: -Number.MAX_VALUE,
      width: 0,
      height: 0,
      rotation: -180,
      skew: -89,
    });

    expect(boxes(graph, ['a'])).toEqual([]);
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

  it('property: an extreme member makes its scope publish completely or not at all', () => {
    const position = fc.constantFrom(
      -Number.MAX_VALUE,
      -Number.MAX_VALUE / 2,
      -1,
      -0,
      0,
      1,
      Number.MAX_VALUE / 2,
      Number.MAX_VALUE,
    );
    const size = fc.constantFrom(
      -0,
      0,
      1,
      10,
      Number.MAX_VALUE / 2,
      Number.MAX_VALUE,
    );
    const rotation = fc.constantFrom(-180, -90, -0, 0, 17, 90, 180);
    const skew = fc.constantFrom(-89, -18, -0, 0, 1, 18, 89);

    fc.assert(
      fc.property(
        fc.record({
          x: position,
          y: position,
          width: size,
          height: size,
          rotation,
          skew,
        }),
        (extreme) => {
          const graph = createStandaloneSceneGraph();
          addRect(graph, 'extreme', { x: 0, y: 0, width: 10, height: 10 });
          addRect(graph, 'normal', { x: 11, y: -13, width: 40, height: 50 });

          const rawCorners = [
            ...getRotatedCornersWorld(
              extreme.x,
              extreme.y,
              extreme.width,
              extreme.height,
              extreme.rotation,
              extreme.skew,
            ),
            ...getRotatedCornersWorld(11, -13, 40, 50, 0, 0),
          ];
          const xs = rawCorners.map(({ x }) => x);
          const ys = rawCorners.map(({ y }) => y);
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          const width = maxX - minX;
          const height = maxY - minY;
          const centreX = minX + width / 2;
          const centreY = minY + height / 2;
          const boxX = centreX - width / 2;
          const boxY = centreY - height / 2;
          const shouldPublish =
            rawCorners.every(
              ({ x, y }) => Number.isFinite(x) && Number.isFinite(y),
            ) &&
            [
              minX,
              maxX,
              minY,
              maxY,
              width,
              height,
              centreX,
              centreY,
              boxX,
              boxY,
            ].every(Number.isFinite);

          const result = boxesWithOverrides(
            graph,
            ['extreme', 'normal'],
            new Map([['extreme', { transform: extreme }]]),
          );
          expect(result).toHaveLength(shouldPublish ? 1 : 0);
          if (shouldPublish) {
            expect(result[0]!.scope.members.map(({ id }) => id)).toEqual([
              'extreme',
              'normal',
            ]);
            expect(Object.values(result[0]!.box).every(Number.isFinite)).toBe(
              true,
            );
          }
        },
      ),
      {
        examples: [
          [
            {
              x: Number.MAX_VALUE,
              y: Number.MAX_VALUE,
              width: Number.MAX_VALUE,
              height: Number.MAX_VALUE,
              rotation: 90,
              skew: 0,
            },
          ],
        ],
      },
    );
  });

  it.each([
    ['zero-width', { x: 10, y: 20, width: 0, height: 50, rotation: 0 }],
    ['negative-zero degenerate', { x: -0, y: -0, width: -0, height: 0, rotation: -0, skew: -0 }],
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

  it('keeps exact published skew placement separate from the characterized resize frame', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'skewed', {
      x: 40,
      y: -12,
      width: 120,
      height: 70,
      rotation: 37,
      skew: 23,
      flipHorizontal: true,
    });

    const entry = boxes(graph, ['skewed'])[0]!;
    const exact = publishedSelectionBoxPlacement(entry)!;
    const resize = selectionBoxPlacement(entry)!;

    expect(exact.box.width).toBeCloseTo(120, 9);
    expect(exact.box.height).toBeCloseTo(70, 9);
    expect(exact.box.boxToParent).toEqual({
      a: 0.7986355100472928,
      b: 0.6018150231520483,
      c: -0.24192189559966776,
      d: 0.9702957262759965,
      tx: 60.54913574315077,
      ty: -47.06925180878278,
    });

    // Resize retains its pre-existing rotation-only compatibility frame.
    expect(resize.box.width).toBeCloseTo(147.35117899424918, 9);
    expect(resize.box.height).toBeCloseTo(64.43533974167084, 9);
    expect(resize.box.boxToParent).toEqual({
      a: 0.7986355100472928,
      b: 0.6018150231520483,
      c: -0.6018150231520483,
      d: 0.7986355100472928,
      tx: 60.54913574315077,
      ty: -47.0692518087828,
    });

    const reflectHorizontal = (
      placement: typeof exact,
      point: { readonly x: number; readonly y: number },
    ) => mapAffinePoint(
      concatAffine(
        placement.box.boxToParent,
        concatAffine(
          concatAffine(
            translateAffine(placement.box.width / 2, placement.box.height / 2),
            concatAffine(
              scaleAffine(-1, 1),
              translateAffine(-placement.box.width / 2, -placement.box.height / 2),
            ),
          ),
          invertAffine(placement.box.boxToParent),
        ),
      ),
      point,
    );
    const sample = mapAffinePoint(exact.box.boxToParent, { x: 13, y: 19 });
    const exactReflected = reflectHorizontal(exact, sample);
    const resizeReflected = reflectHorizontal(resize, sample);
    expect(Math.hypot(
      exactReflected.x - resizeReflected.x,
      exactReflected.y - resizeReflected.y,
    )).toBeCloseTo(12.503396111656695, 9);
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

  it('rejects a lone-shear policy box whose raw corners collapse to finite zero bounds', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 0, y: 0, width: 10, height: 10 });
    const entry = boxes(graph, ['a'])[0]!;

    expect(
      selectionBoxPlacement({
        ...entry,
        box: {
          x: Number.MAX_VALUE,
          y: 0,
          width: Number.MAX_VALUE,
          height: 10,
          rotation: 90,
          skew: 1,
        },
      }),
    ).toBeNull();
  });

  it('rejects a lone-shear policy box whose finite corners overflow in its rotation frame', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 0, y: 0, width: 10, height: 10 });
    const entry = boxes(graph, ['a'])[0]!;

    expect(
      selectionBoxPlacement({
        ...entry,
        box: {
          x: -Number.MAX_VALUE,
          y: -Number.MAX_VALUE,
          width: 0,
          height: 0,
          rotation: -135,
          skew: -89,
        },
      }),
    ).toBeNull();
  });

  /**
   * THE MEASURED RULE (probe R5): a selection across two frames draws TWO boxes,
   * one per scope — not one hull over both. The frames are at different offsets
   * and the members are different sizes, so a hull would be a single box wider
   * than either of these and centred between them.
   */
  it('publishes the same shared hull to both parent scopes', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300, width: 2000, height: 2000 });
    addFrame(graph, 'f2', { x: 1000, y: 700, width: 2000, height: 2000 });
    addRect(graph, 'a', { x: 100, y: 100, width: 100, height: 100 }, 'f1');
    addRect(graph, 'd', { x: 150, y: 150, width: 200, height: 100 }, 'f2');

    const result = boxes(graph, ['a', 'd']);
    expect(result).toHaveLength(2);
    expect(result.map((s) => s.scope.parentId)).toEqual(['f1', 'f2']);
    expect(result.map((s) => ({ ...s.box }))).toEqual([
      { x: 600, y: 400, width: 750, height: 550, rotation: 0, skew: 0 },
      { x: 600, y: 400, width: 750, height: 550, rotation: 0, skew: 0 },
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
    expect(result[0]!.box.width).toBeCloseTo(779.9038106, 4);
    // 200×100 at 30° bounds to ±(100cos30 + 50sin30) on x.
    expect(result[1]!.box).toEqual(result[0]!.box);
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

  it('delegates an unmodified nested-skew member to its committed world corners', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'outer', { x: 85, y: -40, width: 900, height: 700 });
    graph.updateComponent('outer', 'transform', { rotation: 17, skew: 31 });
    addFrame(graph, 'parent', { x: 130, y: 95, width: 460, height: 360 }, 'outer');
    graph.updateComponent('parent', 'transform', { rotation: -23, skew: -19 });
    addRect(
      graph,
      'child',
      { x: 48, y: 62, width: 96, height: 54, rotation: 28, skew: 11 },
      'parent',
    );

    const entry = boxes(graph, ['child'])[0]!;
    const published = getRotatedCornersWorld(
      entry.box.x,
      entry.box.y,
      entry.box.width,
      entry.box.height,
      entry.box.rotation,
      entry.box.skew,
    );
    const committed = getNodeWorldCorners(graph, 'child');
    if (!committed) throw new Error('child has no committed world corners');
    for (let index = 0; index < 4; index++) {
      expect(published[index]!.x).toBeCloseTo(committed[index]!.x, 7);
      expect(published[index]!.y).toBeCloseTo(committed[index]!.y, 7);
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

  it('measures one node from one presence frame when the gesture clears between reads', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 10, y: 20, width: 100, height: 50, rotation: 0 });
    let reads = 0;
    const presence = {
      getLocalPresence: () => {
        reads += 1;
        return reads === 1
          ? {
              gestureId: 'last-live-frame',
              kind: 'resize' as const,
              nodeIds: ['a'],
              overrides: new Map([
                ['a', { transform: { x: 10, y: 20, width: 140, height: 50, rotation: 0 } }],
              ]),
            }
          : null;
      },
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

    expect(reads).toBe(1);
    expect(only!.box.width).toBeCloseTo(140, 9);
  });

  it('measures every member from one captured presence frame', () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, 'a', { x: 10, y: 20, width: 20, height: 10 });
    addRect(graph, 'b', { x: 50, y: 40, width: 30, height: 20 });
    let reads = 0;
    const presence = {
      getLocalPresence: () => {
        reads += 1;
        return reads === 1
          ? {
              gestureId: 'coherent-frame',
              kind: 'resize' as const,
              nodeIds: ['a', 'b'],
              overrides: new Map([
                ['a', { transform: { x: 100, y: 200, width: 40, height: 20, rotation: 0 } }],
                ['b', { transform: { x: 260, y: 230, width: 60, height: 30, rotation: 0 } }],
              ]),
            }
          : null;
      },
      getRemotePresences: () => new Map(),
      setLocalPresence: () => {},
      subscribe: () => () => {},
    } as unknown as PresenceProvider;

    const [only] = selectionScopeBoxes({
      selectedIds: new Set(['a', 'b']),
      graph,
      presence,
      worldTransformCache: new WorldTransformCache(),
    });

    expect(reads).toBe(1);
    expect(only!.box).toEqual({
      x: 100,
      y: 200,
      width: 220,
      height: 60,
      rotation: 0,
      skew: 0,
    });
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
