import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { projectOrderedAutoLayout } from '../../../src/systems/sceneGeometry/defaultStages';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import type { GeometryReadView } from '../../../src/systems/sceneGeometry/types';

describe('auto-layout visibility', () => {
  it('does not walk the hierarchy for nodes that cannot run flex layout', () => {
    const graph = createStandaloneSceneGraph();
    const ids = Array.from({ length: 100 }, () => {
      const node = createTestNode('rect');
      graph.addNode(node);
      return node.id;
    });
    const base = graphGeometryRead(graph);
    let parentReads = 0;
    projectOrderedAutoLayout(
      {
        ...base,
        getParentId(id) {
          parentReads++;
          return base.getParentId(id);
        },
      },
      ids,
    );
    expect(parentReads).toBe(0);
  });

  it('walks each ancestor chain once, not once per node under it', () => {
    const graph = createStandaloneSceneGraph();
    const ids: string[] = [];
    let parent: string | undefined;
    for (let depth = 0; depth < 200; depth += 1) {
      const node = createTestNode('frame');
      graph.addNode(node, parent);
      graph.updateComponent(node.id, 'children', {
        flexLayout: DEFAULT_FLEX_LAYOUT,
      });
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
    projectOrderedAutoLayout(counted, ids.reverse());
    // Linear in the chain: a per-node walk to the root is ~200²/2 = 20 000.
    expect(reads).toBeLessThan(2_000);
  });
});
