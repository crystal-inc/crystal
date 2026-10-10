import fc from 'fast-check';
import { it as property } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { TransformComponent } from '../../../src/nodes/types';
import {
  concatAffine,
  decomposeAffine,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  translateAffine,
  type Affine2D,
} from '../../../src/geometry/affine';
import {
  getNodeWorldBounds,
  getWorldBoxOrigin,
  getWorldTransform,
} from '../../../src/geometry';
import { createNode } from '../../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../../src/testing';

/** Independent compositional definition: centre, rotate/skew, reflect, uncentre.
 * Keeps floating-point association/normalization part of the geometry contract. */
function composedTransform(t: TransformComponent): Affine2D {
  const radians = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const skew = ((t.skew ?? 0) * Math.PI) / 180;
  const cx = t.width / 2;
  const cy = t.height / 2;
  return concatAffine(
    concatAffine(
      concatAffine(translateAffine(t.x + cx, t.y + cy), {
        a: cos,
        b: sin,
        c: -sin * Math.cos(skew) + cos * Math.sin(skew),
        d: cos * Math.cos(skew) + sin * Math.sin(skew),
        tx: 0,
        ty: 0,
      }),
      { a: t.flipHorizontal ? -1 : 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    ),
    translateAffine(-cx, -cy),
  );
}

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
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  Number.NaN,
];
const cell = fc.oneof(fc.double(), fc.constantFrom(...extremes));
const transform = fc.record({
  x: cell,
  y: cell,
  width: cell,
  height: cell,
  rotation: cell,
  skew: fc.option(cell, { nil: undefined }),
  flipHorizontal: fc.option(fc.boolean(), { nil: undefined }),
});

property.prop([fc.array(transform, { maxLength: 4 })], {
  seed: 20261011,
  numRuns: 400,
})(
  'preserves exact legacy origin, full transform and bounds for nested raw transform inputs',
  (transforms) => {
    const graph = createStandaloneSceneGraph();
    const nodes = transforms.map((value, index) => {
      const node = createNode('frame');
      node.id = `node-${index}`;
      node.parentId = index === 0 ? null : `node-${index - 1}`;
      node.components.transform = value;
      return node;
    });
    const byId = new Map(nodes.map((node) => [node.id, node]));
    graph.getNode = (id) => byId.get(id);
    try {
      const id = nodes.at(-1)?.id ?? 'missing';
      const node = graph.getNode(id);
      let expected = { x: 0, y: 0, rotation: 0, skew: 0, scaleX: 1, scaleY: 1 };
      if (node) {
        const { width, height } = node.components.transform;
        const world = nodeWorldAffine(graph, id);
        const centre = mapAffinePoint(world, { x: width / 2, y: height / 2 });
        expected = {
          x: centre.x - width / 2,
          y: centre.y - height / 2,
          ...decomposeAffine(world),
        };
      }
      const full = getWorldTransform(graph, id);
      for (const key of [
        'x',
        'y',
        'rotation',
        'skew',
        'scaleX',
        'scaleY',
      ] as const)
        expect(Object.is(full[key], expected[key]), key).toBe(true);
      const origin = getWorldBoxOrigin(graph, id);
      for (const key of ['x', 'y'] as const)
        expect(Object.is(origin[key], expected[key]), key).toBe(true);
      expect(getNodeWorldBounds(graph, id)).toEqual({
        x: expected.x,
        y: expected.y,
        width: node?.components.transform.width ?? 0,
        height: node?.components.transform.height ?? 0,
      });
    } finally {
      graph.destroy();
    }
  },
);

function expectSameCells(t: TransformComponent): void {
  const actual = transformAffine(t);
  const expected = composedTransform(t);
  for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
    expect(Object.is(actual[key], expected[key]), key).toBe(true);
  }
}

describe('transform affine composition', () => {
  it('preserves every cell exactly, including signed zero and non-finite input', () => {
    fc.assert(fc.property(transform, expectSameCells), {
      seed: 20261002,
      numRuns: 1000,
    });
  });

  it('preserves the zero threshold and overflow for each input independently', () => {
    const base = {
      x: 0.137,
      y: -0.223,
      width: 97,
      height: 43,
      rotation: 37,
      skew: 11,
    };
    for (const key of [
      'x',
      'y',
      'width',
      'height',
      'rotation',
      'skew',
    ] as const) {
      for (const value of extremes) {
        for (const flipHorizontal of [false, true]) {
          expectSameCells({ ...base, [key]: value, flipHorizontal });
        }
      }
    }
  });
});
