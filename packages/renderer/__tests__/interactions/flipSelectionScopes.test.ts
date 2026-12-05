import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { createNode, type TransformComponent } from '@repo/engine/nodes';
import {
  IDENTITY_AFFINE,
  WorldTransformCache,
  concatAffine,
  getNodeWorldCorners,
  mapAffinePoint,
  transformAffine,
  type Affine2D,
  type AffineBox,
  type FlipAxis,
  type Point,
} from '@repo/engine/geometry';
import { SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { flipSelectionScopes } from '../../src/interactions/gestures/flipSelectionScopes';
import {
  selectionScopeBoxes,
  type SelectionScopeBox,
} from '../../src/rendering/helpers/selectionScopeBoxes';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

const noPresence = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

interface BoxSpec {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
  readonly skew?: number;
  readonly flipHorizontal?: boolean;
}

function addNode(
  graph: Graph,
  type: 'frame' | 'rect',
  id: string,
  box: BoxSpec,
  parentId?: string,
): void {
  graph.addNode(
    {
      ...createNode(type, {
        transform: {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          rotation: box.rotation ?? 0,
          ...(box.skew !== undefined ? { skew: box.skew } : {}),
          ...(box.flipHorizontal !== undefined
            ? { flipHorizontal: box.flipHorizontal }
            : {}),
        },
      }),
      id,
    },
    parentId,
  );
}

function boxes(
  graph: Graph,
  ids: readonly string[],
): readonly SelectionScopeBox[] {
  return selectionScopeBoxes({
    selectedIds: new Set(ids),
    graph,
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
  });
}

function applyUpdates(
  graph: Graph,
  updates: Map<string, Partial<TransformComponent>> | null,
): void {
  if (!updates) return;
  graph.batchUpdate(() => {
    for (const [id, patch] of updates) {
      graph.updateComponent(id, 'transform', patch);
    }
  });
}

function worldCornersFromPatch(
  patch: Partial<TransformComponent>,
  parentWorld: Affine2D = IDENTITY_AFFINE,
): Point[] {
  const transform = patch as TransformComponent;
  const world = concatAffine(parentWorld, transformAffine(transform));
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ].map((point) => mapAffinePoint(world, point));
}

function expectPointClose(actual: Point, expected: Point, digits = 7): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
}

function expectCornersClose(
  actual: readonly Point[],
  expected: readonly Point[],
  digits = 7,
): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, point] of actual.entries()) {
    expectPointClose(point, expected[index]!, digits);
  }
}

/** Independent scalar oracle: solve the published box basis, reflect locally, map back. */
function reflectInPublishedBox(
  point: Point,
  box: AffineBox,
  axis: FlipAxis,
): Point {
  const rotation = (box.rotation * Math.PI) / 180;
  const skew = (box.skew * Math.PI) / 180;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const xAxis = { x: cos, y: sin };
  const yAxis = {
    x: -sin * Math.cos(skew) + cos * Math.sin(skew),
    y: cos * Math.cos(skew) + sin * Math.sin(skew),
  };
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const origin = {
    x: centre.x - (xAxis.x * box.width) / 2 - (yAxis.x * box.height) / 2,
    y: centre.y - (xAxis.y * box.width) / 2 - (yAxis.y * box.height) / 2,
  };
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const determinant = xAxis.x * yAxis.y - xAxis.y * yAxis.x;
  const local = {
    x: (yAxis.y * dx - yAxis.x * dy) / determinant,
    y: (-xAxis.y * dx + xAxis.x * dy) / determinant,
  };
  const reflected = {
    x: axis === 'horizontal' ? box.width - local.x : local.x,
    y: axis === 'vertical' ? box.height - local.y : local.y,
  };
  return {
    x: origin.x + xAxis.x * reflected.x + yAxis.x * reflected.y,
    y: origin.y + xAxis.y * reflected.x + yAxis.y * reflected.y,
  };
}

function expectedCorners(
  graph: Graph,
  id: string,
  box: AffineBox,
  axis: FlipAxis,
): Point[] {
  return getNodeWorldCorners(graph, id)!.map((point) =>
    reflectInPublishedBox(point, box, axis),
  );
}

describe('flipSelectionScopes on both axes', () => {
  it('reflects a lone rotated, skewed, initially mirrored member in its published box', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'rect', 'single', {
      x: 40,
      y: -12,
      width: 120,
      height: 70,
      rotation: 37,
      skew: 23,
      flipHorizontal: true,
    });
    expect(flipSelectionScopes([], 'horizontal')).toEqual(new Map());
    const scopeBoxes = boxes(graph, ['single']);
    const originalScopes = structuredClone(scopeBoxes);
    for (const axis of ['horizontal', 'vertical'] as const) {
      const expected = expectedCorners(
        graph,
        'single',
        scopeBoxes[0]!.box,
        axis,
      );

      const updates = flipSelectionScopes(scopeBoxes, axis);

      expect(scopeBoxes).toEqual(originalScopes);
      expect(updates).not.toBeNull();
      expect([...updates!.keys()]).toEqual(['single']);
      expectCornersClose(
        worldCornersFromPatch(updates!.get('single')!),
        expected,
      );
    }
  });

  it('reflects a lopsided same-parent selection as one wrapper', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'rect', 'a', {
      x: 1510,
      y: 2680,
      width: 80,
      height: 40,
    });
    addNode(graph, 'rect', 'b', {
      x: 1760,
      y: 2740,
      width: 60,
      height: 140,
      rotation: 25,
    });
    const scopeBoxes = boxes(graph, ['a', 'b']);
    expect(scopeBoxes).toHaveLength(1);
    const beforeCentres = new Map([
      ['a', { x: 1550, y: 2700 }],
      ['b', { x: 1790, y: 2810 }],
    ]);
    const originalScopes = structuredClone(scopeBoxes);
    for (const axis of ['horizontal', 'vertical'] as const) {
      const expected = new Map(
        ['a', 'b'].map((id) => [
          id,
          expectedCorners(graph, id, scopeBoxes[0]!.box, axis),
        ]),
      );

      const updates = flipSelectionScopes(scopeBoxes, axis);

      expect(scopeBoxes).toEqual(originalScopes);
      expect(updates).not.toBeNull();
      expect([...updates!.keys()].sort()).toEqual(['a', 'b']);
      for (const id of ['a', 'b']) {
        const corners = worldCornersFromPatch(updates!.get(id)!);
        expectCornersClose(corners, expected.get(id)!);
        const centre = {
          x: (corners[0]!.x + corners[2]!.x) / 2,
          y: (corners[0]!.y + corners[2]!.y) / 2,
        };
        const before = beforeCentres.get(id)!;
        const movedAxis = axis === 'horizontal' ? 'x' : 'y';
        expect(Math.abs(centre[movedAxis] - before[movedAxis])).toBeGreaterThan(
          50,
        );
      }
    }
  });

  it('reflects each cross-parent scope independently in its own published box', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'frame', 'p1', {
      x: 1400,
      y: 3000,
      width: 0,
      height: 0,
      rotation: 17,
    });
    addNode(graph, 'frame', 'p2', {
      x: 1850,
      y: 3200,
      width: 0,
      height: 0,
      rotation: -29,
    });
    addNode(
      graph,
      'rect',
      'a',
      {
        x: 65,
        y: 55,
        width: 90,
        height: 50,
        rotation: 13,
      },
      'p1',
    );
    addNode(
      graph,
      'rect',
      'b',
      {
        x: -5,
        y: 120,
        width: 150,
        height: 60,
        rotation: -11,
      },
      'p2',
    );
    const scopeBoxes = boxes(graph, ['a', 'b']);
    expect(scopeBoxes.map(({ scope }) => scope.parentId)).toEqual(['p1', 'p2']);
    const originalScopes = structuredClone(scopeBoxes);
    for (const axis of ['horizontal', 'vertical'] as const) {
      const expected = new Map(
        scopeBoxes.flatMap(({ scope, box }) =>
          scope.members.map(
            ({ id }) => [id, expectedCorners(graph, id, box, axis)] as const,
          ),
        ),
      );

      const updates = flipSelectionScopes(scopeBoxes, axis);

      expect(scopeBoxes).toEqual(originalScopes);
      expect(updates).not.toBeNull();
      expect([...updates!.keys()].sort()).toEqual(['a', 'b']);
      for (const entry of scopeBoxes) {
        for (const { id } of entry.scope.members) {
          expectCornersClose(
            worldCornersFromPatch(updates!.get(id)!, entry.scope.parentWorld),
            expected.get(id)!,
          );
        }
      }
    }
  });
});

it('property: every finite lone box matches the independent published-box reflection oracle', () => {
  const finiteBox = fc.record({
    x: fc.integer({ min: -2000, max: 2000 }),
    y: fc.integer({ min: -2000, max: 2000 }),
    width: fc.integer({ min: 1, max: 400 }),
    height: fc.integer({ min: 1, max: 400 }),
    rotation: fc.integer({ min: -179, max: 179 }),
    skew: fc.integer({ min: -60, max: 60 }),
    flipHorizontal: fc.boolean(),
  });
  fc.assert(
    fc.property(
      finiteBox,
      fc.constantFrom<FlipAxis>('horizontal', 'vertical'),
      (box, axis) => {
        const graph = createStandaloneSceneGraph();
        addNode(graph, 'rect', 'subject', box);
        const scopeBoxes = boxes(graph, ['subject']);
        const expected = expectedCorners(
          graph,
          'subject',
          scopeBoxes[0]!.box,
          axis,
        );

        const updates = flipSelectionScopes(scopeBoxes, axis);

        expect(updates).not.toBeNull();
        expect([...updates!.keys()]).toEqual(['subject']);
        expectCornersClose(
          worldCornersFromPatch(updates!.get('subject')!),
          expected,
          6,
        );
      },
    ),
    { numRuns: 100 },
  );
});

it('rejects independent invalid frames before returning any patches', () => {
  const graph = createStandaloneSceneGraph();
  addNode(graph, 'rect', 'valid', {
    x: 10,
    y: 20,
    width: 90,
    height: 50,
  });
  addNode(graph, 'rect', 'invalid', {
    x: 200,
    y: 150,
    width: 70,
    height: 120,
  });
  const validEntry = boxes(graph, ['valid'])[0]!;
  const entry = boxes(graph, ['invalid'])[0]!;
  const original = structuredClone([validEntry, entry]);
  expect(flipSelectionScopes([validEntry, entry], 'horizontal')).not.toBeNull();

  const invalidations = [
    [
      'a nonfinite published box',
      (entry: SelectionScopeBox) => ({
        ...entry,
        box: { ...entry.box, x: Number.POSITIVE_INFINITY },
      }),
    ],
    [
      'a singular parent transform',
      (entry: SelectionScopeBox) => ({
        ...entry,
        scope: {
          ...entry.scope,
          parentWorld: { a: 1, b: 0, c: 1, d: 0, tx: 0, ty: 0 },
        },
      }),
    ],
    [
      'an overflowing box-to-parent transform',
      (entry: SelectionScopeBox) => ({
        ...entry,
        scope: {
          ...entry.scope,
          parentWorld: { ...entry.scope.parentWorld, tx: -Number.MAX_VALUE },
        },
        box: { ...entry.box, x: Number.MAX_VALUE },
      }),
    ],
  ] as const;

  for (const [label, invalidate] of invalidations) {
    expect(
      flipSelectionScopes([validEntry, invalidate(entry)], 'horizontal'),
      label,
    ).toBeNull();
    expect([validEntry, entry]).toEqual(original);
  }
});

it('rejects a valid and invalid scope atomically without writes, notifications, or history', () => {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const origin = { kind: 'flip-selection-scopes-test' };
  const graph = new SceneGraph(ydoc, yNodes, origin);
  const undo = new Y.UndoManager(yNodes, {
    trackedOrigins: new Set([origin]),
    captureTimeout: 0,
  });
  addNode(graph, 'rect', 'valid', {
    x: 10,
    y: 20,
    width: 90,
    height: 50,
    rotation: 17,
  });
  addNode(graph, 'rect', 'invalid', {
    x: 200,
    y: 150,
    width: 70,
    height: 120,
    rotation: -23,
  });
  undo.clear();
  graph.getRecentNodeChanges();
  let notifications = 0;
  const unsubscribe = graph.subscribeAll(() => {
    notifications += 1;
  });
  const validEntry = boxes(graph, ['valid'])[0]!;
  const invalidBase = boxes(graph, ['invalid'])[0]!;
  const invalidEntry = {
    ...invalidBase,
    box: { ...invalidBase.box, x: Number.POSITIVE_INFINITY },
  };
  const beforeVersion = graph.getVersion();
  const beforeTransforms = [...graph.getAllNodes()].map(([id, node]) => [
    id,
    { ...node.components.transform },
  ]);

  const result = flipSelectionScopes([validEntry, invalidEntry], 'vertical');
  applyUpdates(graph, result);

  expect(result).toBeNull();
  expect(graph.getVersion()).toBe(beforeVersion);
  expect(
    [...graph.getAllNodes()].map(([id, node]) => [
      id,
      { ...node.components.transform },
    ]),
  ).toEqual(beforeTransforms);
  expect(notifications).toBe(0);
  expect(undo.undoStack).toHaveLength(0);
  unsubscribe();
  undo.destroy();
  graph.destroy();
  ydoc.destroy();
});
