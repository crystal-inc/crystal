import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { describe, expect } from 'vitest';
import {
  mapAffineBoxBounds,
  mapAffinePoint,
} from '../../../src/geometry/affine';
import {
  boundsFromPoints,
  computeCombinedBounds,
} from '../../../src/geometry/transform';
import { isFinitePoint, type Point } from '../../../src/geometry/types';
import { getNodeWorldCorners } from '../../../src/geometry/worldCorners';
import { createNode } from '../../../src/nodes/factory';
import type { TransformComponent } from '../../../src/nodes/types';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { arbTransformComponent } from './_affineBoxArbitraries';

const extremes = [
  0,
  -0,
  Number.MIN_VALUE,
  -Number.MIN_VALUE,
  1e-13,
  -1e-13,
  1e-12,
  -1e-12,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
  Infinity,
  -Infinity,
  NaN,
];
const cell = fc.oneof(fc.double(), fc.constantFrom(...extremes));
const affine = fc.record({
  a: cell,
  b: cell,
  c: cell,
  d: cell,
  tx: cell,
  ty: cell,
});

describe('scalar corner bounds', () => {
  it.prop([affine, cell, cell], { seed: 20261002, numRuns: 2000 })(
    'matches the normalized four-corner definition exactly',
    (matrix, width, height) => {
      const points = [
        mapAffinePoint(matrix, { x: 0, y: 0 }),
        mapAffinePoint(matrix, { x: width, y: 0 }),
        mapAffinePoint(matrix, { x: width, y: height }),
        mapAffinePoint(matrix, { x: 0, y: height }),
      ];
      const expected = points.every(isFinitePoint)
        ? boundsFromPoints(points)
        : null;
      const actual = mapAffineBoxBounds(matrix, width, height);
      if (expected === null) expect(actual).toBeNull();
      else {
        expect(actual).not.toBeNull();
        for (const key of ['x', 'y', 'width', 'height'] as const)
          expect(Object.is(actual![key], expected[key]), key).toBe(true);
      }
    },
  );
});

const rawTransform = fc.record({
  x: cell,
  y: cell,
  width: cell,
  height: cell,
  rotation: cell,
  skew: fc.option(cell, { nil: undefined }),
  flipHorizontal: fc.boolean(),
});

function forest(transform: fc.Arbitrary<TransformComponent>) {
  return fc.array(
    fc.record({
      transform,
      parentSlot: fc.integer({ min: 0, max: 12 }),
      missingParent: fc.boolean(),
      selected: fc.boolean(),
    }),
    { maxLength: 12 },
  );
}

function expectCombinedCornerOracle(
  entries: readonly {
    transform: TransformComponent;
    parentSlot: number;
    missingParent: boolean;
    selected: boolean;
  }[],
) {
  const nodes = entries.map((entry, index) => {
    const node = createNode('frame');
    node.id = `node-${index}`;
    // This structural reader also exercises malformed/non-finite input that
    // production creation rejects before geometry reaches this boundary.
    node.components.transform = entry.transform;
    node.parentId = entry.missingParent
      ? 'missing-parent'
      : index === 0 || entry.parentSlot === 0
        ? null
        : `node-${(entry.parentSlot - 1) % index}`;
    return node;
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ids = new Set([
    ...nodes
      .filter((_, index) => entries[index]!.selected)
      .map((node) => node.id),
    'missing-selection',
  ]);
  const graph = createStandaloneSceneGraph();
  const trace: string[] = [];
  graph.getNode = (id) => {
    trace.push(id);
    return byId.get(id);
  };
  try {
    const points: Point[] = [];
    for (const id of ids) {
      const corners = getNodeWorldCorners(graph, id);
      if (corners) points.push(...corners);
    }
    const expected = boundsFromPoints(points);
    const expectedTrace = trace.slice();
    trace.length = 0;
    const actual = computeCombinedBounds(graph, ids);
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(Object.is(actual[key], expected[key]), key).toBe(true);
    expect(trace).toEqual(expectedTrace);
  } finally {
    graph.destroy();
  }
}

describe('combined world corner envelope', () => {
  it.prop([forest(arbTransformComponent())], { seed: 20261011, numRuns: 600 })(
    'matches materialized corners and graph reads for rotated, skewed and reflected forests',
    expectCombinedCornerOracle,
  );

  it.prop([forest(fc.oneof(arbTransformComponent(), rawTransform))], {
    seed: 20261011,
    numRuns: 400,
  })(
    'preserves exact normalization, degenerate and non-finite rejection across mixed forests',
    expectCombinedCornerOracle,
  );
});
