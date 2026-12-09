import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes';
import type { BaseNode } from '../../src/nodes';
import type { SceneGraphLike } from '../../src/scene';
import type { Bounds } from '../../src/geometry';
import {
  IDENTITY_AFFINE,
  concatAffine,
  invertAffine,
  isFiniteAffine,
  mapAffineVector,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  rotationAffine,
  transformAffine,
  translateAffine,
  wrapSignedDegrees,
  type Affine2D,
} from '../../src/geometry/affine';

/**
 * Test-local world AABB: map the node's four local corners
 * `(0,0),(w,0),(w,h),(0,h)` through its composed `nodeWorldAffine`, then take the
 * axis-aligned min/max. Re-derives the affine-composition coverage that the
 * removed `getNodeWorldAabb` helper used to exercise, independent of any product
 * geometry helper.
 */
function worldAabb(graph: SceneGraphLike, id: string): Bounds {
  const node = graph.getNode(id)!;
  const { width, height } = node.components.transform;
  const matrix = nodeWorldAffine(graph, id);
  const corners = [
    mapAffinePoint(matrix, { x: 0, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: height }),
    mapAffinePoint(matrix, { x: 0, y: height }),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function graphWithNodes(nodes: readonly BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return {
    getNode: (id: string) => byId.get(id),
    getAncestors: () => {
      throw new Error('nodeWorldAffine must own parent traversal');
    },
  } as unknown as SceneGraphLike;
}

describe('canonical affine geometry', () => {
  it.each(['a', 'b', 'c', 'd', 'tx', 'ty'] as const)(
    'rejects an affine whose %s cell is non-finite',
    (field) => {
      expect(
        isFiniteAffine({
          ...IDENTITY_AFFINE,
          [field]: Number.NEGATIVE_INFINITY,
        }),
      ).toBe(false);
    },
  );

  it('accepts every finite affine cell', () => {
    expect(
      isFiniteAffine({
        a: Number.MAX_VALUE,
        b: -Number.MAX_VALUE,
        c: 0,
        d: -0,
        tx: Number.MIN_VALUE,
        ty: -Number.MIN_VALUE,
      }),
    ).toBe(true);
  });

  it('matches render-core D10 local affine order', () => {
    const node = createNode('rect', {
      transform: {
        x: 10,
        y: 20,
        width: 80,
        height: 40,
        rotation: 90,
        flipHorizontal: true,
      },
    });
    expect(nodeLocalAffine(node)).toEqual({
      a: 0,
      b: -1,
      c: -1,
      d: 0,
      tx: 70,
      ty: 80,
    });
  });

  it('rotates a child position through its parent matrix', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 90 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 0, width: 80, height: 20, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);

    expect(worldAabb(graph, child.id)).toEqual({
      x: 80,
      y: 150,
      width: 20,
      height: 80,
    });
  });

  it('throws a descriptive invariant error for cyclic parent links', () => {
    const firstNode = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const secondNode = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const first = {
      ...firstNode,
      id: 'first',
      parentId: 'second',
    };
    const second = {
      ...secondNode,
      id: 'second',
      parentId: 'first',
    };
    const graph = graphWithNodes([first, second]);

    expect(() => nodeWorldAffine(graph, first.id)).toThrowError(
      "nodeWorldAffine('first'): cycle detected at node 'first'",
    );
  });

  it('composes a deep parent chain in intrinsic root-to-child order', () => {
    const grandparent = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 90 },
      }),
      id: 'grandparent',
      parentId: null,
    };
    const parent = {
      ...createNode('frame', {
        transform: { x: 20, y: 0, width: 40, height: 40, rotation: 0 },
      }),
      id: 'parent',
      parentId: grandparent.id,
    };
    const child = {
      ...createNode('rect', {
        transform: { x: 10, y: 0, width: 10, height: 20, rotation: 0 },
      }),
      id: 'child',
      parentId: parent.id,
    };
    const byId = new Map(
      [grandparent, parent, child].map((node) => [node.id, node]),
    );
    const graph = {
      getNode: (id: string) => byId.get(id),
      // SceneGraphLike does not define ancestor ordering. A canonical affine
      // traversal must derive order from parentId instead of trusting this.
      getAncestors: () => [grandparent, parent],
    } as unknown as SceneGraphLike;

    expect(worldAabb(graph, child.id)).toEqual({
      x: 80,
      y: 30,
      width: 20,
      height: 10,
    });
  });

  it('freezes the shared identity matrix at runtime and types its fields as readonly', () => {
    const invalidMutation = (value: Affine2D): void => {
      // @ts-expect-error Affine matrices are immutable values.
      value.a = 2;
    };
    void invalidMutation;
    expect(Object.isFrozen(IDENTITY_AFFINE)).toBe(true);
    expect(() => Object.assign(IDENTITY_AFFINE, { a: 2 })).toThrowError(
      TypeError,
    );
    expect(IDENTITY_AFFINE).toEqual({
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      tx: 0,
      ty: 0,
    });
  });

  it('builds a translation with no linear part', () => {
    expect(translateAffine(7, -3)).toEqual({
      ...IDENTITY_AFFINE,
      tx: 7,
      ty: -3,
    });
  });

  it('maps a world translation vector back through a rotated parent affine', () => {
    const parent = createNode('frame', {
      transform: {
        x: 125,
        y: -40,
        width: 200,
        height: 120,
        rotation: 37,
        flipHorizontal: true,
      },
    });
    const parentAffine = nodeLocalAffine(parent);
    const worldDelta = { x: 91.25, y: -47.75 };

    const localDelta = mapAffineVector(invertAffine(parentAffine), worldDelta);

    const roundTrip = mapAffineVector(parentAffine, localDelta);
    expect(roundTrip.x).toBeCloseTo(worldDelta.x, 12);
    expect(roundTrip.y).toBeCloseTo(worldDelta.y, 12);
  });
});

describe('rotationAffine', () => {
  // A zero-size local box rotates about its origin, as a pure rotation must.
  const localRotation = (rotation: number) =>
    transformAffine({ x: 0, y: 0, width: 0, height: 0, rotation });

  it('is the exact identity at zero in both rotation entry points', () => {
    const matrix = rotationAffine(0);
    expect(matrix).toEqual(IDENTITY_AFFINE);
    expect(matrix).toEqual(localRotation(0));
  });

  it('turns positive CLOCKWISE on a y-down canvas', () => {
    const matrix = rotationAffine(90);
    // A quarter turn sends the X axis onto the Y axis.
    expect(mapAffinePoint(matrix, { x: 1, y: 0 })).toEqual({ x: 0, y: 1 });
    expect(matrix).toMatchObject({ tx: 0, ty: 0 });
    expect(matrix).toEqual(localRotation(90));
  });

  it('never carries a translation', () => {
    for (const degrees of [-180, -37, 360]) {
      expect(rotationAffine(degrees), String(degrees)).toMatchObject({
        tx: 0,
        ty: 0,
      });
    }
  });

  it.each([15, 30, 37, 45, 180, -30, -90, 137.5, 359.5])(
    'agrees with transformAffine bit for bit at %s degrees',
    (degrees) => {
      const matrix = rotationAffine(degrees);
      // The gesture and renderer must see the same exact matrix.
      expect(matrix).toEqual(localRotation(degrees));
      expect(matrix).toMatchObject({ tx: 0, ty: 0 });
    },
  );
});

describe('wrapSignedDegrees', () => {
  it.each([
    [180, -180],
    [540, -180],
    [-180, -180],
    [-540, -180],
    [330, -30],
    [-30, -30],
    [360, 0],
    [-0, 0],
  ])('maps %s to the canonical representative %s', (input, expected) => {
    expect(wrapSignedDegrees(input)).toBe(expected);
  });
});

describe('local matrices during scene edits', () => {
  it('matches all three normalized compositions at floating-point boundaries', () => {
    for (const width of [0, 1e-12, 6.5, 1e16, Number.MAX_VALUE, Infinity]) {
      for (const x of [
        -width / 2,
        -1e-13,
        -0,
        1e-12,
        1 / 3,
        Number.MAX_VALUE,
      ]) {
        for (const flipHorizontal of [false, true]) {
          const height = 1.125;
          const y = -0.5625 + x;
          const flip = { ...IDENTITY_AFFINE, a: flipHorizontal ? -1 : 1 };
          const expected = concatAffine(
            concatAffine(
              concatAffine(
                translateAffine(x + width / 2, y + height / 2),
                IDENTITY_AFFINE,
              ),
              flip,
            ),
            translateAffine(-width / 2, -height / 2),
          );
          expect(
            transformAffine({
              x,
              y,
              width,
              height,
              rotation: 0,
              flipHorizontal,
            }),
          ).toStrictEqual(expected);
        }
      }
    }
  });

  it('keeps the normalized matrix chain for rotated, sheared and invalid inputs', () => {
    for (const rotation of [-0, 1e-12, 90, 141.375, Infinity]) {
      for (const skew of [-12.75, 0, 44, NaN]) {
        for (const flipHorizontal of [false, true]) {
          const angle = (rotation * Math.PI) / 180;
          const shear = (skew * Math.PI) / 180;
          const cos = Math.cos(angle),
            sin = Math.sin(angle);
          const basis = {
            a: cos,
            b: sin,
            c: -sin * Math.cos(shear) + cos * Math.sin(shear),
            d: cos * Math.cos(shear) + sin * Math.sin(shear),
            tx: 0,
            ty: 0,
          };
          const flip = { ...IDENTITY_AFFINE, a: flipHorizontal ? -1 : 1 };
          const frame = {
            x: 1e-13,
            y: -3,
            width: 9.25,
            height: 6,
            rotation,
            skew,
            flipHorizontal,
          };
          const expected = concatAffine(
            concatAffine(
              concatAffine(
                translateAffine(
                  frame.x + frame.width / 2,
                  frame.y + frame.height / 2,
                ),
                basis,
              ),
              flip,
            ),
            translateAffine(-frame.width / 2, -frame.height / 2),
          );
          expect(transformAffine(frame)).toStrictEqual(expected);
        }
      }
    }
  });

  it('does not evaluate angles for axis-aligned cards and their children', () => {
    const cos = vi.spyOn(Math, 'cos');
    try {
      transformAffine({ x: 12.4, y: 20, width: 22, height: 45, rotation: 0 });
      expect(cos).not.toHaveBeenCalled();
    } finally {
      cos.mockRestore();
    }
  });
});
