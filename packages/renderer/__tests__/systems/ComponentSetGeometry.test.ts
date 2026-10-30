import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { getNodeWorldCorners } from '@repo/engine/geometry';
import { materializeSceneGeometry } from '../../src/systems/SceneGeometryProjection';

function fixture(setRotation = 0, variantRotation = 37) {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: {
        x: 100,
        y: 200,
        width: 500,
        height: 400,
        rotation: setRotation,
      },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  graph.addNode(
    {
      ...createNode('frame', {
        transform: {
          x: 30,
          y: 40,
          width: 100,
          height: 60,
          rotation: variantRotation,
        },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    },
    'set',
  );
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 15, y: 10, width: 20, height: 15, rotation: -13 },
      }),
      id: 'content',
    },
    'variant',
  );
  const addSecond = () =>
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 220, y: 80, width: 120, height: 80, rotation: -25 },
          componentVariant: { coordinates: {} },
        }),
        id: 'second',
      },
      'set',
    );
  return { graph, addSecond };
}

function expectSameCorners(
  actual: ReturnType<typeof getNodeWorldCorners>,
  expected: ReturnType<typeof getNodeWorldCorners>,
) {
  expect(actual).not.toBeNull();
  expect(expected).not.toBeNull();
  expected!.forEach((point, index) => {
    expect(actual![index]!.x).toBeCloseTo(point.x, 7);
    expect(actual![index]!.y).toBeCloseTo(point.y, 7);
  });
}

// These spec tests expose confirmed gaps in wrapper orientation. Once the
// geometry owner is repaired, replace `it.fails` with `it` so the behavior is
// protected normally. Expected failures must not be reported as implemented.
describe('ComponentSet geometry — requested orientation', () => {
  it.fails.each([37, 90, -45])(
    'matches its lone variant at %s degrees without moving its content (EXPECTED FAIL — axis-aligned wrapper)',
    (rotation) => {
      const { graph } = fixture(0, rotation);
      try {
        const variant = getNodeWorldCorners(graph, 'variant');
        const content = getNodeWorldCorners(graph, 'content');
        materializeSceneGeometry(graph, ['set']);
        expect(graph.getNode('set')!.components.transform).toMatchObject({
          x: 130,
          y: 240,
          width: 100,
          height: 60,
          rotation,
        });
        expectSameCorners(getNodeWorldCorners(graph, 'set'), variant);
        expectSameCorners(getNodeWorldCorners(graph, 'variant'), variant);
        expectSameCorners(getNodeWorldCorners(graph, 'content'), content);
        const version = graph.getVersion();
        materializeSceneGeometry(graph, ['set']);
        expect(graph.getVersion()).toBe(version);
      } finally {
        graph.destroy();
      }
    },
  );

  it.fails(
    'uses an unrotated padded wrapper for two variants without moving either subtree (EXPECTED FAIL — wrapper retains rotation)',
    () => {
      const { graph, addSecond } = fixture(35);
      addSecond();
      try {
        const ids = ['variant', 'second', 'content'];
        const before = ids.map((id) => getNodeWorldCorners(graph, id));
        materializeSceneGeometry(graph, ['set']);
        const transform = graph.getNode('set')!.components.transform;
        expect(transform.rotation).toBe(0);
        const points = before.slice(0, 2).flatMap((corners) => corners!);
        expect(transform.x).toBeCloseTo(
          Math.min(...points.map((p) => p.x)) - 20,
          7,
        );
        expect(transform.y).toBeCloseTo(
          Math.min(...points.map((p) => p.y)) - 20,
          7,
        );
        expect(transform.width).toBeCloseTo(
          Math.max(...points.map((p) => p.x)) - transform.x + 20,
          7,
        );
        expect(transform.height).toBeCloseTo(
          Math.max(...points.map((p) => p.y)) - transform.y + 20,
          7,
        );
        ids.forEach((id, index) =>
          expectSameCorners(getNodeWorldCorners(graph, id), before[index]!),
        );
      } finally {
        graph.destroy();
      }
    },
  );

  it.fails(
    'matches the surviving rotated variant after deleting the second variant (EXPECTED FAIL — axis-aligned wrapper)',
    () => {
      const { graph, addSecond } = fixture();
      addSecond();
      try {
        materializeSceneGeometry(graph, ['set']);
        const variant = getNodeWorldCorners(graph, 'variant');
        const content = getNodeWorldCorners(graph, 'content');
        graph.removeNode('second');
        materializeSceneGeometry(graph, ['set']);
        expect(graph.getNode('set')!.components.transform).toMatchObject({
          width: 100,
          height: 60,
          rotation: 37,
        });
        expectSameCorners(getNodeWorldCorners(graph, 'set'), variant);
        expectSameCorners(getNodeWorldCorners(graph, 'content'), content);
      } finally {
        graph.destroy();
      }
    },
  );
});
