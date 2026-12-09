import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { createInstanceNode } from '@repo/engine/nodes';
import { DEFAULT_GEOMETRY_STAGES } from '../../../src/systems/sceneGeometry/defaultStages';
import {
  graphGeometryRead,
  orderedGeometryIds,
} from '../../../src/systems/sceneGeometry/readPlan';
import { resolvedInstanceGeometryGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import type { GeometryStageContext } from '../../../src/systems/sceneGeometry/types';

/** One page holding a component set and `count` instances of it, each in a frame. */
function pageWithInstances(count: number) {
  const graph = createStandaloneSceneGraph();
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
  });
  graph.addNode(set);
  graph.addNode(variant, set.id);
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const frame = createTestNode('frame');
    graph.addNode(frame);
    const instance = createInstanceNode({
      transform: variant.components.transform,
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance, frame.id);
    ids.push(frame.id, instance.id);
  }
  return { graph, ids };
}

describe('geometry reads that cost an instance walk', () => {
  it('orders a resolved view by depth without resolving its instances', () => {
    const { graph, ids } = pageWithInstances(4);
    const index = createTestComponentIndex(graph);
    let componentReads = 0;
    const components = new Proxy(index, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        return typeof value === 'function'
          ? (...args: unknown[]) => {
              componentReads += 1;
              return (value as (...a: unknown[]) => unknown).apply(
                target,
                args,
              );
            }
          : value;
      },
    });
    const read = graphGeometryRead(
      resolvedInstanceGeometryGraph({ pageId: 'page', graph, components }),
    );
    orderedGeometryIds(read, new Set(ids), 'bottom-up');
    expect(componentReads).toBe(0);
    // Resolution moves no node: the structural parent is the resolved one's.
    for (const id of ids)
      expect(read.getParentId(id)).toBe(read.getNode(id)?.parentId);
    expect(componentReads).toBeGreaterThan(0);
  });

  it('pauses between the text nodes it defers when there is no metrics provider', () => {
    const { graph, ids } = pageWithInstances(3);
    const stage = DEFAULT_GEOMETRY_STAGES.find(
      (s) => s.name === 'text-intrinsic',
    )!;
    const base = graphGeometryRead(graph);
    let reads = 0;
    const read = {
      ...base,
      getNode(id: string) {
        reads += 1;
        return base.getNode(id);
      },
    };
    const steps = stage.projectSteps!(
      {
        baseRead: read,
        read,
        affectedIds: new Set(ids),
        textLayoutMetrics: null,
        deferOutput: () => {},
      } as unknown as GeometryStageContext,
      () => true,
    );
    let suspended = 0;
    while (!steps.next().done) {
      suspended += 1;
      // At most one node read between two suspensions.
      expect(reads).toBeLessThanOrEqual(suspended);
    }
    expect(reads).toBe(ids.length);
    expect(suspended).toBe(ids.length);
  });
});
