import { it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { projectNodeBoxes } from '@repo/renderer/render-core/chrome/projectNodeBoxes';

it('projects and culls boxes independently and reports each re-baseline reason by node ID', () => {
  const graph = createStandaloneSceneGraph();
  const plain = createNode('rect', {
    transform: { x: 100, y: 50, width: 40, height: 20, rotation: 0 },
  });
  const gradient = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    fills: {
      fills: [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  const shadow = createNode('rect', {
    transform: { x: 40, y: 0, width: 10, height: 10, rotation: 0 },
    fills: { fills: [solidFill({ r: 0.5, g: 0.5, b: 0.5, a: 1 })] },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.4 },
          offset: { x: 0, y: 4 },
          radius: 8,
          spread: 0,
        },
      ],
    },
  });
  const instance = createNode('frame', {
    transform: { x: 80, y: 0, width: 40, height: 40, rotation: 0 },
    instance: { componentSetId: 'cs1', variantId: 'v1' },
  });
  const outsideSmallFrame = createNode('rect', {
    transform: { x: 110, y: 40, width: 10, height: 10, rotation: 0 },
  });
  const offscreen = createNode('rect', {
    transform: { x: 5000, y: 0, width: 10, height: 10, rotation: 0 },
  });
  const nodes = [
    plain,
    gradient,
    shadow,
    instance,
    outsideSmallFrame,
    offscreen,
  ];
  for (const node of nodes) {
    graph.addNode(node, null);
  }

  const boxes = projectNodeBoxes(graph, {
    x: 10,
    y: 5,
    scale: 2,
    dpr: 2,
    deviceWidth: 2000,
    deviceHeight: 2000,
  });
  expect(boxes).toHaveLength(5);
  const byId = new Map(boxes.map((box) => [box.id, box]));
  // world→CSS: (100*2+10, 50*2+5) = (210,105); ×dpr 2 → (420,210).
  const projected = byId.get(plain.id)!;
  expect(projected.x).toBeCloseTo(420);
  expect(projected.y).toBeCloseTo(210);
  expect(projected.width).toBeCloseTo(160);
  expect(projected.height).toBeCloseTo(80);
  expect(projected.kind).toBe('rect');
  expect(projected.reBaseline).toBe(false);
  for (const node of [gradient, shadow, instance]) {
    expect(byId.get(node.id)?.reBaseline, node.id).toBe(true);
  }
  expect(byId.has(offscreen.id)).toBe(false);
  expect(byId.has(outsideSmallFrame.id)).toBe(true);

  const smallFrame = projectNodeBoxes(graph, {
    x: 0,
    y: 0,
    scale: 1,
    dpr: 1,
    deviceWidth: 100,
    deviceHeight: 100,
  });
  expect(smallFrame.map((box) => box.id).sort()).toEqual(
    [plain.id, gradient.id, shadow.id, instance.id].sort(),
  );
});
