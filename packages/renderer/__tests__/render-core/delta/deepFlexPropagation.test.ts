import { expect, it, vi } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  materializeSceneGeometry,
  SceneGeometryProjection,
} from '../../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import { projectWireAutoLayout } from '../../../src/render-core/delta/projectWireAutoLayout';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { projectAutoLayoutDeparture } from '../../../src/interactions/gestures/NodeDragInteraction/AutoLayoutDeparture';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const work = vi.hoisted(() => ({ solves: 0 }));
vi.mock('@repo/engine/layout', async (importOriginal) => {
  const layout = await importOriginal<typeof import('@repo/engine/layout')>();
  return {
    ...layout,
    resolveFlexLayout: (
      ...args: Parameters<typeof layout.resolveFlexLayout>
    ) => {
      work.solves++;
      return layout.resolveFlexLayout(...args);
    },
  };
});

it('propagates a root allocation through nested Fill frames', () => {
  const graph = createStandaloneSceneGraph();
  const count = 4096;
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const node = createTestNode('frame', {
        transform: { width: i ? 20 + (i % 113) : 640, height: 50 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 0, left: 0, right: 0, bottom: 0 },
          },
        },
        ...(i
          ? {
              layoutChild: {
                sizing: {
                  horizontal: 'fill' as const,
                  vertical: 'fixed' as const,
                },
                participation: 'flow' as const,
                bounds: { horizontal: {}, vertical: {} },
              },
            }
          : {}),
      });
      graph.addNode({ ...node, id: String(i) }, i ? String(i - 1) : null);
    }
  });
  try {
    const projected = projectWireAutoLayout(
      [...graph.getAllNodes().values()],
      graph,
      undefined,
    );
    expect(projected.converged).toBe(true);
    expect(
      projected.nodes.get(String(count - 1))?.components.transform.width,
    ).toBe(640);
    expect(work.solves).toBeLessThanOrEqual(count * 4);
    work.solves = 0;
    const interactive = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
    );
    expect(interactive.diagnostics).toEqual([]);
    expect(interactive.patches.get(String(count - 1))?.transform?.width).toBe(
      640,
    );
    expect(work.solves).toBeLessThanOrEqual(count * 8);
  } finally {
    graph.destroy();
  }
}, 60000);

it('projects and emits the same nested Fill reflow after a preview departure', () => {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  const owner = localScene.forOwner(Symbol('departure'));
  const pool = new DecodedPoolV2();
  const layout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical' as const,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    distribution: { mode: 'packed', gap: 0 } as const,
  };
  const addFrame = (
    id: string,
    parentId: string | null,
    width: number,
    height: number,
    mode: 'hug' | 'fixed' | 'fill',
    end = false,
  ) => {
    const sizing = mode === 'hug' ? 'hug' : 'fixed';
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { width, height },
          children: {
            flexLayout: {
              ...layout,
              sizing: { horizontal: sizing, vertical: sizing },
              alignment: {
                horizontal: end ? 'end' : 'start',
                vertical: 'start',
              },
            },
          },
          ...(mode === 'fill' && {
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: 'fill', vertical: 'fixed' },
            },
          }),
        }),
        id,
      },
      parentId,
    );
  };
  const target = () => pool.get(serializer.internedId('target')!);
  try {
    addFrame('outer', null, 300, 120, 'hug');
    addFrame('source', 'outer', 300, 50, 'hug');
    for (const [id, width, height] of [
      ['departing', 300, 40],
      ['retained', 100, 10],
    ] as const) {
      graph.addNode(
        { ...createTestNode('rect', { transform: { width, height } }), id },
        'source',
      );
    }
    addFrame('fill-a', 'outer', 300, 70, 'fill');
    addFrame('fill-b', 'fill-a', 300, 60, 'fill', true);
    addFrame('target', 'fill-b', 40, 20, 'fixed');
    let fixedParent = 'outer';
    for (let depth = 0; depth < 64; depth++) {
      const id = `fixed-${depth}`;
      addFrame(id, fixedParent, 40, 20, 'fixed');
      fixedParent = id;
    }
    materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    expect(target()).toMatchObject({ x: 260, w: 40 });

    owner.reparent('departing', null);
    work.solves = 0;
    const departure = projectAutoLayoutDeparture(
      effectiveSceneGraph(graph, localScene),
      new Set(['source']),
    );
    expect(departure?.graph.getNode('outer')?.components.transform.width).toBe(
      100,
    );
    expect
      .soft(departure?.graph.getNode('target')?.components.transform.x)
      .toBe(60);
    expect
      .soft(departure?.query({ x: 70, y: 15, width: 0, height: 0 }))
      .toContain('target');
    expect(work.solves).toBeLessThan(32);
    work.solves = 0;
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['departing'])),
    );
    expect.soft(target()).toMatchObject({ x: 60, w: 40 });
    expect(serializer.projectedTransform('target')?.x).toBe(60);
    expect(work.solves).toBeLessThan(32);

    owner.releaseReparent('departing');
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['departing'])),
    );
    expect(target()).toMatchObject({ x: 260, w: 40 });
    expect(serializer.projectedTransform('target')).toBeUndefined();

    graph.updateComponent('departing', 'transform', { width: 120 });
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['departing'])),
    );
    expect(target()).toMatchObject({ x: 80, w: 40 });
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});
