import { describe, expect, it } from 'vitest';
import {
  canonicalLinearSegment,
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
  ])(
    'uses transformed endpoints for a $type in parent space',
    ({ type, start, end }) => {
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
    },
  );

  it('reads endpoint geometry, not the nominal box, through a rotated parent', () => {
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

    // The line reports the box its ENDPOINTS span once carried through the
    // rotated parent — not its stored 1-unit-tall transform box, which is what
    // makes a polyline's reported position differ from its transform origin.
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
    expect(lineWorld.width).toBeCloseTo(
      Math.abs(endpointWorld[1]!.x - endpointWorld[0]!.x),
      12,
    );

    // The rect, under a parent turned the other way, reports its four corners'
    // world span — the branch `localPositionPoints` takes for everything that
    // is not a polyline, and a different answer from the line's on every axis.
    const rectAffine = nodeWorldAffine(graph, rect.id);
    const rectCorners = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 25 },
      { x: 0, y: 25 },
    ].map((corner) => mapAffinePoint(rectAffine, corner));
    expect(rectWorld.x).toBeCloseTo(
      Math.min(...rectCorners.map((c) => c.x)),
      12,
    );
    expect(rectWorld.y).toBeCloseTo(
      Math.min(...rectCorners.map((c) => c.y)),
      12,
    );
  });
});
