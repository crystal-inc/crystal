import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { alternatingLayoutScene } from '../../_alternatingLayoutScene';
import { projectWireAutoLayout } from '../../../src/render-core/delta/projectWireAutoLayout';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';

const inputs = (graph: SceneGraph, ids: readonly string[]): BaseNode[] =>
  ids.map((id) => graph.getNode(id)!);

describe('projectWireAutoLayout', () => {
  it('keeps the stored geometry of a layout that never settles instead of throwing', () => {
    const { graph, ids } = alternatingLayoutScene();
    const projection = projectWireAutoLayout(inputs(graph, ids), graph, undefined);
    expect(projection.converged).toBe(false);
    for (const id of ids)
      expect(projection.nodes.get(id)!.components.transform).toEqual(
        graph.getNode(id)!.components.transform,
      );
  });

  it('settles the same wrapped row once its Fill items keep a wrap basis', () => {
    const { graph, ids } = alternatingLayoutScene(118);
    const projection = projectWireAutoLayout(inputs(graph, ids), graph, undefined);
    expect(projection.converged).toBe(true);
  });

  it('reports a settled layout as converged', () => {
    const graph = createStandaloneSceneGraph();
    const container = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 40 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'horizontal' },
      },
    });
    graph.addNode(container, null);
    const child = createNode('frame', {
      transform: { x: 0, y: 0, width: 20, height: 20 },
    });
    graph.addNode(child, container.id);
    const projection = projectWireAutoLayout(
      inputs(graph, [container.id, child.id]),
      graph,
      undefined,
    );
    expect(projection.converged).toBe(true);
  });

  it('still mirrors the whole page when one layout never settles', () => {
    const { graph, ids } = alternatingLayoutScene();
    const other = createNode('rect', {
      transform: { x: 300, y: 0, width: 40, height: 40 },
    });
    graph.addNode(other, null);
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(
      pool,
      new DeltaSerializerV2(graph, new LocalScene(graph)).serializeBulk(),
    );
    expect(pool.sortedIds()).toHaveLength(ids.length + 1);
  });
});
