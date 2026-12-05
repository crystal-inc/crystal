import { describe, expect, it } from 'vitest';
import {
  computeCombinedBounds,
  getNodeRotatedVisualBounds,
  getNodeWorldCorners,
} from '../../src/geometry';
import type { Affine2D } from '../../src/geometry/affine';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode, TransformComponent } from '../../src/nodes/types';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
import { createStandaloneSceneGraph } from '../../src/testing';

const ROOT_TRANSFORM: TransformComponent = {
  x: 40,
  y: -30,
  width: 260,
  height: 180,
  rotation: 17,
  skew: 31,
};

const MIDDLE_TRANSFORM: TransformComponent = {
  x: 55,
  y: 24,
  width: 150,
  height: 110,
  rotation: -11,
  skew: -22,
};

const LEAF_TRANSFORM: TransformComponent = {
  x: 19,
  y: 13,
  width: 73,
  height: 41,
  rotation: 28,
  skew: 16,
};

/**
 * Test-only affine math. This deliberately does not import the production
 * matrix builders: the expected corners must still catch a wrong composition
 * order, a dropped axis scale, or a pivot-sign error in those builders.
 */
function multiply(left: Affine2D, right: Affine2D): Affine2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    tx: left.a * right.tx + left.c * right.ty + left.tx,
    ty: left.b * right.tx + left.d * right.ty + left.ty,
  };
}

function explicitLocalMatrix(transform: TransformComponent): Affine2D {
  const rotation = (transform.rotation * Math.PI) / 180;
  const skew = ((transform.skew ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const cosSkew = Math.cos(skew);
  const sinSkew = Math.sin(skew);
  const flip = transform.flipHorizontal ? -1 : 1;
  const a = cos * flip;
  const b = sin * flip;
  const c = -sin * cosSkew + cos * sinSkew;
  const d = cos * cosSkew + sin * sinSkew;
  const centerX = transform.width / 2;
  const centerY = transform.height / 2;

  return {
    a,
    b,
    c,
    d,
    tx: transform.x + centerX - a * centerX - c * centerY,
    ty: transform.y + centerY - b * centerX - d * centerY,
  };
}

function explicitWorldCorners(
  root: TransformComponent,
  middle: TransformComponent,
  leaf: TransformComponent,
) {
  const world = multiply(
    multiply(explicitLocalMatrix(root), explicitLocalMatrix(middle)),
    explicitLocalMatrix(leaf),
  );
  return [
    { x: 0, y: 0 },
    { x: leaf.width, y: 0 },
    { x: leaf.width, y: leaf.height },
    { x: 0, y: leaf.height },
  ].map(({ x, y }) => ({
    x: world.a * x + world.c * y + world.tx,
    y: world.b * x + world.d * y + world.ty,
  }));
}

function nestedSkewFixture(
  rootTransform: TransformComponent = ROOT_TRANSFORM,
  leafTransform: TransformComponent = LEAF_TRANSFORM,
) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', { transform: rootTransform });
  const middle = createNode('frame', { transform: MIDDLE_TRANSFORM });
  const leaf = createNode('rect', { transform: leafTransform });
  graph.addNode(root);
  graph.addNode(middle, root.id);
  graph.addNode(leaf, middle.id);
  return { graph, leafId: leaf.id };
}

function expectCornersClose(
  actual: NonNullable<ReturnType<typeof getNodeWorldCorners>>,
  expected: ReturnType<typeof explicitWorldCorners>,
) {
  actual.forEach((point, index) => {
    expect(point.x).toBeCloseTo(expected[index]!.x, 9);
    expect(point.y).toBeCloseTo(expected[index]!.y, 9);
  });
}

describe('getNodeWorldCorners', () => {
  it('projects all four corners and both bounds through the full nested-skew ancestor matrix', () => {
    const { graph, leafId } = nestedSkewFixture();

    const corners = getNodeWorldCorners(graph, leafId);

    expect(corners).not.toBeNull();
    expectCornersClose(
      corners!,
      explicitWorldCorners(
        ROOT_TRANSFORM,
        MIDDLE_TRANSFORM,
        LEAF_TRANSFORM,
      ),
    );

    expect(corners).toHaveLength(4);
    // Independent ancestor matrix calculation; both original readers retain the literal envelope.
    const expected = {
      x: 116.34164132083765,
      y: -8.13223365752276,
      width: 64.8188156681949,
      height: 72.38816087157534,
    };
    const combined = computeCombinedBounds(graph, new Set([leafId]));
    const visual = getNodeRotatedVisualBounds(graph, leafId);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(combined[key], `combined ${key}`).toBeCloseTo(expected[key], 6);
      expect(visual[key], `visual ${key}`).toBeCloseTo(expected[key], 9);
    }
    graph.destroy();
  });

  it('preserves local corner order through an ancestor mirror', () => {
    const root = { ...ROOT_TRANSFORM, flipHorizontal: true };
    const { graph, leafId } = nestedSkewFixture(root);

    const corners = getNodeWorldCorners(graph, leafId);

    expect(corners).not.toBeNull();
    expectCornersClose(
      corners!,
      explicitWorldCorners(root, MIDDLE_TRANSFORM, LEAF_TRANSFORM),
    );
  });

  it('returns all four mapped corners for a zero-width box', () => {
    const leaf = { ...LEAF_TRANSFORM, width: 0 };
    const { graph, leafId } = nestedSkewFixture(ROOT_TRANSFORM, leaf);

    const corners = getNodeWorldCorners(graph, leafId);

    expect(corners).not.toBeNull();
    expect(corners).toHaveLength(4);
    expectCornersClose(
      corners!,
      explicitWorldCorners(ROOT_TRANSFORM, MIDDLE_TRANSFORM, leaf),
    );
  });

  it('fails closed for missing nodes and non-finite geometry', () => {
    const node = createNode('rect', { transform: LEAF_TRANSFORM });
    const invalidNode: BaseNode = {
      ...node,
      components: {
        ...node.components,
        transform: {
          ...node.components.transform,
          width: Number.POSITIVE_INFINITY,
        },
      },
    };
    const graph = {
      getNode: (id: string) => id === invalidNode.id ? invalidNode : undefined,
    } as SceneGraphLike;

    expect(getNodeWorldCorners(graph, 'missing')).toBeNull();
    expect(getNodeWorldCorners(graph, invalidNode.id)).toBeNull();
  });
});


it('maps asymmetric stroke outsets through the same rotated local box', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 50, rotation: 90 },
  });
  graph.addNode(frame);
  // Rotation about (50,25): (x,y) -> (75-y, x-25).
  expect(
    getNodeWorldCorners(graph, frame.id, {
      left: 1,
      top: 2,
      right: 3,
      bottom: 4,
    }),
  ).toEqual([
    { x: 77, y: -26 },
    { x: 77, y: 78 },
    { x: 21, y: 78 },
    { x: 21, y: -26 },
  ]);
  graph.destroy();
});
