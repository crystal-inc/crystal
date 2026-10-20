import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { projectAutoLayout } from '../../../src/systems/sceneGeometry/defaultStages';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import type { GeometryReadView } from '../../../src/systems/sceneGeometry/types';

describe('auto-layout visibility', () => {
  it('walks each ancestor chain once, not once per node under it', () => {
    const graph = createStandaloneSceneGraph();
    const ids: string[] = [];
    let parent: string | undefined;
    for (let depth = 0; depth < 200; depth += 1) {
      const node = createTestNode('frame');
      graph.addNode(node, parent);
      ids.push(node.id);
      parent = node.id;
    }
    const base = graphGeometryRead(graph);
    let reads = 0;
    const counted: GeometryReadView = {
      ...base,
      getNode(id) {
        reads += 1;
        return base.getNode(id);
      },
    };
    projectAutoLayout(counted, ids);
    // Linear in the chain: a per-node walk to the root is ~200²/2 = 20 000.
    expect(reads).toBeLessThan(2_000);
  });
});
