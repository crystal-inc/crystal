import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { projectAgentCanvasGeometry } from '@/features/agent/canvas/agentCanvasGeometry';

const transform = fc.record({
  x: fc.integer({ min: -500, max: 500 }),
  y: fc.integer({ min: -500, max: 500 }),
  width: fc.integer({ min: 1, max: 200 }),
  height: fc.integer({ min: 1, max: 200 }),
  rotation: fc.integer({ min: -180, max: 180 }),
  skew: fc.integer({ min: -60, max: 60 }),
});

it.prop([
  transform,
  transform,
  fc.record({
    x: fc.integer({ min: -1000, max: 1000 }),
    y: fc.integer({ min: -1000, max: 1000 }),
    scale: fc.integer({ min: 1, max: 80 }).map((value) => value / 10),
  }),
])('camera projection translates and uniformly scales every affine corner and its enclosing bounds', (parent, child, camera) => {
  const graph = createStandaloneSceneGraph();
  try {
    graph.addNode({ ...createNode('frame', { transform: parent }), id: 'parent' });
    graph.addNode({ ...createNode('rect', { transform: child }), id: 'child' }, 'parent');
    const [world] = projectAgentCanvasGeometry(graph, ['child'], { x: 0, y: 0, scale: 1 });
    const [screen] = projectAgentCanvasGeometry(graph, ['child'], camera);
    expect(world).toBeDefined();
    expect(screen).toBeDefined();
    for (let index = 0; index < 4; index++) {
      expect(screen!.points[index]!.x).toBeCloseTo(world!.points[index]!.x * camera.scale + camera.x, 8);
      expect(screen!.points[index]!.y).toBeCloseTo(world!.points[index]!.y * camera.scale + camera.y, 8);
    }
    expect(screen!.left).toBeCloseTo(world!.left * camera.scale + camera.x, 8);
    expect(screen!.top).toBeCloseTo(world!.top * camera.scale + camera.y, 8);
    expect(screen!.width).toBeCloseTo(world!.width * camera.scale, 8);
    expect(screen!.height).toBeCloseTo(world!.height * camera.scale, 8);
    for (const point of screen!.points) {
      expect(point.x).toBeGreaterThanOrEqual(screen!.left);
      expect(point.x).toBeLessThanOrEqual(screen!.left + screen!.width + 1e-8);
      expect(point.y).toBeGreaterThanOrEqual(screen!.top);
      expect(point.y).toBeLessThanOrEqual(screen!.top + screen!.height + 1e-8);
    }
  } finally {
    graph.destroy();
  }
});
