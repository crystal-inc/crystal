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
  it('uses the allocated width inside a nested Hug container on the wire', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: { width: 200, height: 100 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    graph.addNode(outer);
    const fill = {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    } as const;
    const nested = createNode('frame', {
      transform: { width: 100, height: 50 },
      layoutChild: fill,
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    graph.addNode(nested, outer.id);
    const stretched = createNode('rect', { layoutChild: fill });
    graph.addNode(stretched, nested.id);
    const intrinsic = createNode('rect', {
      transform: { width: 40, height: 20 },
    });
    graph.addNode(intrinsic, nested.id);

    const projected = projectWireAutoLayout(
      inputs(graph, [outer.id, nested.id, stretched.id, intrinsic.id]),
      graph,
      undefined,
    );
    expect(projected.converged).toBe(true);
    expect(projected.nodes.get(nested.id)?.components.transform.width).toBe(
      200,
    );
    expect(projected.nodes.get(stretched.id)?.components.transform.width).toBe(
      200,
    );
    expect(graph.getNode(nested.id)?.components.transform.width).toBe(100);
  });

  it('keeps a nonconvergent row on the wire and settles it after an authored wrap-basis repair', () => {
    const { graph, ids } = alternatingLayoutScene();
    try {
      const readTransforms = () =>
        ids.map((id) => ({ ...graph.getNode(id)!.components.transform }));
      const original = readTransforms();
      const projection = projectWireAutoLayout(
        inputs(graph, ids),
        graph,
        undefined,
      );
      expect(projection.converged).toBe(false);
      expect(
        ids.map((id) => projection.nodes.get(id)!.components.transform),
      ).toEqual(original);
      expect(readTransforms()).toEqual(original);

      const other = createNode('rect', {
        transform: { x: 300, y: 0, width: 40, height: 40 },
      });
      graph.addNode(other, null);
      const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
      try {
        const pool = new DecodedPoolV2();
        applyDeltaV2ToPool(pool, serializer.serializeBulk());
        expect(pool.sortedIds()).toHaveLength(ids.length + 1);
        expect(pool.get(serializer.internedId(other.id)!)?.w).toBe(40);
      } finally {
        serializer.dispose();
      }
      expect(readTransforms()).toEqual(original);

      for (const id of ids.slice(1)) {
        graph.updateComponent(id, 'layoutChild', { wrapBasis: 118 });
        expect(graph.getNode(id)?.components.layoutChild?.wrapBasis).toBe(118);
      }
      expect(
        projectWireAutoLayout(inputs(graph, ids), graph, undefined).converged,
      ).toBe(true);
    } finally {
      graph.destroy();
    }
  });

  it('bounds an oscillating row independently of unrelated settled containers', () => {
    const { graph, ids } = alternatingLayoutScene();
    const stable = Array.from({ length: 128 }, () =>
      createNode('frame', {
        children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
    );
    try {
      graph.batchUpdate(() => {
        for (const node of stable) graph.addNode(node);
      });
      const projection = projectWireAutoLayout(
        inputs(graph, [...ids, ...stable.map((node) => node.id)]),
        graph,
        undefined,
      );
      expect(projection.converged).toBe(false);
      expect(projection.passes).toBeLessThanOrEqual(18);
    } finally {
      graph.destroy();
    }
  });
});
