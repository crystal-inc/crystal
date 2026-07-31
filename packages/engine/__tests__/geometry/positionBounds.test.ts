import { describe, expect, it } from 'vitest';
import {
  canonicalLinearSegment,
  computeCombinedPositionBounds,
  getNodePositionBoundsInParent,
  getNodePositionBoundsInWorld,
  mapAffinePoint,
  nodeWorldAffine,
} from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';

describe('position bounds', () => {
  it.each([
    {
      type: 'line' as const,
      start: { x: 40.25, y: 10.5 },
      end: { x: 40.25, y: 90.75 },
    },
    {
      type: 'arrow' as const,
      start: { x: 80.5, y: 70.25 },
      end: { x: 20.75, y: 10.5 },
    },
  ])('uses transformed endpoints for a $type in parent space', ({
    type,
    start,
    end,
  }) => {
    const geometry = canonicalLinearSegment(start, end);
    const node = createNode(type, {
      transform: geometry.transform,
      points: { points: geometry.points },
    });

    const bounds = getNodePositionBoundsInParent(node);
    expect(bounds.x).toBeCloseTo(Math.min(start.x, end.x), 12);
    expect(bounds.y).toBeCloseTo(Math.min(start.y, end.y), 12);
    expect(bounds.width).toBeCloseTo(Math.abs(end.x - start.x), 12);
    expect(bounds.height).toBeCloseTo(Math.abs(end.y - start.y), 12);
  });

  it('unions endpoint and box geometry in world space across transformed parents', () => {
    const graph = createStandaloneSceneGraph();
    const lineParent = createNode('frame', {
      transform: {
        x: 100,
        y: 50,
        width: 300,
        height: 200,
        rotation: 15,
      },
    });
    const rectParent = createNode('frame', {
      transform: {
        x: -80,
        y: 250,
        width: 200,
        height: 150,
        rotation: -20,
      },
    });
    graph.addNode(lineParent);
    graph.addNode(rectParent);

    const geometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 90.5, y: 70.25 },
    );
    const line = createNode('line', {
      transform: geometry.transform,
      points: { points: geometry.points },
    });
    const rect = createNode('rect', {
      transform: { x: 30, y: 40, width: 50, height: 25, rotation: 35 },
    });
    graph.addNode(line, lineParent.id);
    graph.addNode(rect, rectParent.id);

    const lineWorld = getNodePositionBoundsInWorld(graph, line.id);
    const rectWorld = getNodePositionBoundsInWorld(graph, rect.id);
    const combined = computeCombinedPositionBounds(
      graph,
      new Set([line.id, rect.id]),
    );

    const lineAffine = nodeWorldAffine(graph, line.id);
    const endpointWorld = geometry.points.map(([x, y]) =>
      mapAffinePoint(lineAffine, { x, y }),
    );
    expect(lineWorld.x).toBeCloseTo(
      Math.min(endpointWorld[0]!.x, endpointWorld[1]!.x),
      12,
    );
    expect(lineWorld.y).toBeCloseTo(
      Math.min(endpointWorld[0]!.y, endpointWorld[1]!.y),
      12,
    );
    expect(combined.x).toBeCloseTo(Math.min(lineWorld.x, rectWorld.x), 12);
    expect(combined.y).toBeCloseTo(Math.min(lineWorld.y, rectWorld.y), 12);
    expect(combined.x + combined.width).toBeCloseTo(
      Math.max(
        lineWorld.x + lineWorld.width,
        rectWorld.x + rectWorld.width,
      ),
      12,
    );
    expect(combined.y + combined.height).toBeCloseTo(
      Math.max(
        lineWorld.y + lineWorld.height,
        rectWorld.y + rectWorld.height,
      ),
      12,
    );
  });
});
