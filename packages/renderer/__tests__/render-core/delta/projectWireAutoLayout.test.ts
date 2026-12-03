import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  componentLayerId,
  LocalScene,
  type SceneGraph,
} from '@repo/engine/scene';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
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

  it('keeps the stored geometry of a layout that never settles instead of throwing', () => {
    const { graph, ids } = alternatingLayoutScene();
    const projection = projectWireAutoLayout(inputs(graph, ids), graph, undefined);
    expect(projection.converged).toBe(false);
    for (const id of ids)
      expect(projection.nodes.get(id)!.components.transform).toEqual(
        graph.getNode(id)!.components.transform,
      );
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

const fillRow = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
};
const fillItem = {
  ...DEFAULT_FLEX_ITEM_LAYOUT,
  sizing: { horizontal: 'fill' as const, vertical: 'fixed' as const },
};

it('lays an instance out again at the Fill width its parent gives it', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 0, y: 500, width: 100, height: 40 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { width: 100, height: 40 },
        componentVariant: { coordinates: {} },
        children: { clipContent: false, flexLayout: fillRow },
      }),
      id: 'variant',
    },
    'set',
  );
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { width: 100, height: 40 },
        layoutChild: fillItem,
        componentLayer: { id: componentLayerId('bar') },
      }),
      id: 'bar',
    },
    'variant',
  );
  graph.addNode({
    ...createTestNode('frame', {
      transform: { width: 300, height: 40 },
      children: { clipContent: false, flexLayout: fillRow },
    }),
    id: 'parent',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { width: 100, height: 40 },
        instance: { componentSetId: 'set', variantId: 'variant' },
        layoutChild: fillItem,
      }),
      id: 'inst',
    },
    'parent',
  );
  const p = projectWireAutoLayout(
    [graph.getNode('parent')!, graph.getNode('inst')!],
    graph,
    { pageId: 'page', components: createTestComponentIndex(graph) },
  );
  expect(p.nodes.get('inst')!.components.transform.width).toBe(300);
  const result = p.occurrences.get('inst')!;
  if (result.status !== 'resolved') throw new Error(result.status);
  expect(result.tree.root.node.components.transform.width).toBe(300);
  // Its Fill layer follows the box it is emitted at, not the authored 100.
  expect(
    result.tree.layers.map((layer) => layer.node.components.transform.width),
  ).toEqual([300]);
});

it('lays out the parent again at the height an instance takes at its Fill width', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 0, y: 500, width: 200, height: 20 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  // Four 50-wide chips that wrap: one line at 200, two at 100.
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { width: 200, height: 20 },
        componentVariant: { coordinates: {} },
        children: {
          clipContent: false,
          flexLayout: {
            ...fillRow,
            sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
            distribution: { mode: 'packed' as const, gap: 0 },
            wrap: true,
          },
        },
      }),
      id: 'variant',
    },
    'set',
  );
  for (let i = 0; i < 4; i++)
    graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { x: i * 50, width: 50, height: 20 },
          layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
          componentLayer: { id: componentLayerId(`chip-${i}`) },
        }),
        id: `chip-${i}`,
      },
      'variant',
    );
  graph.addNode({
    ...createTestNode('frame', {
      transform: { width: 100, height: 40 },
      children: {
        clipContent: false,
        flexLayout: {
          ...fillRow,
          direction: 'vertical' as const,
          sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
          distribution: { mode: 'packed' as const, gap: 0 },
        },
      },
    }),
    id: 'parent',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { width: 200, height: 20 },
        instance: { componentSetId: 'set', variantId: 'variant' },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill' as const, vertical: 'hug' as const },
        },
      }),
      id: 'inst',
    },
    'parent',
  );
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { y: 20, width: 100, height: 20 },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
      }),
      id: 'below',
    },
    'parent',
  );
  const p = projectWireAutoLayout(
    [graph.getNode('parent')!, graph.getNode('inst')!, graph.getNode('below')!],
    graph,
    { pageId: 'page', components: createTestComponentIndex(graph) },
  );
  expect(p.converged).toBe(true);
  const result = p.occurrences.get('inst')!;
  if (result.status !== 'resolved') throw new Error(result.status);
  expect(result.tree.root.node.components.transform).toMatchObject({
    width: 100,
    height: 40,
  });
  // Emitted at the box its layers fill, with the parent laid out around that
  // box rather than the one-line height the instance entered with.
  expect(p.nodes.get('inst')!.components.transform).toMatchObject({
    width: 100,
    height: 40,
  });
  expect(p.nodes.get('below')!.components.transform.y).toBe(40);
  expect(p.nodes.get('parent')!.components.transform.height).toBe(60);
});
