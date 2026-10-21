import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { SceneGeometryProjection } from '../../../src/systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  orderedAffectedIds,
  orderedGeometryIds,
} from '../../../src/systems/sceneGeometry/readPlan';
import type { GeometryStage } from '../../../src/systems/sceneGeometry/types';

describe('projection order sharing', () => {
  it('sorts each order once and hands it to every stage', () => {
    const graph = createStandaloneSceneGraph();
    const root = createTestNode('frame');
    graph.addNode(root);
    for (let index = 0; index < 6; index += 1)
      graph.addNode(createTestNode('rect'), root.id);
    const read = graphGeometryRead(graph);

    const seen: (readonly string[])[] = [];
    const recording = (name: string): GeometryStage => ({
      name,
      project(context) {
        seen.push(orderedAffectedIds(context, 'top-down'));
        seen.push(orderedAffectedIds(context, 'top-down'));
        return new Map();
      },
    });
    new SceneGeometryProjection({
      stages: [recording('first'), recording('second')],
      maxPasses: 3,
    }).project(read);

    expect(seen).toHaveLength(4);
    for (const order of seen) expect(order).toBe(seen[0]);
    expect(seen[0]).toEqual(
      orderedGeometryIds(read, new Set(seen[0]), 'top-down'),
    );
  });
});
