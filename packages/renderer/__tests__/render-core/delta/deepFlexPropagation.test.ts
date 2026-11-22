import { expect, it, vi } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { SceneGeometryProjection } from '../../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import { projectWireAutoLayout } from '../../../src/render-core/delta/projectWireAutoLayout';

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
