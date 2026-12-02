import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Layout from '@repo/engine/layout';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { makeHarness } from '../../interactions/_selectionHarness';
import { resolveAutoLayoutCanvasState } from '../../../src/render-core/chrome/autoLayoutCanvasState';

vi.mock('@repo/engine/layout', async (original) => {
  const actual = await original<typeof import('@repo/engine/layout')>();
  return { ...actual, resolveFlexLayout: vi.fn(actual.resolveFlexLayout) };
});

function scene(childCount: number) {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 100, y: 50, width: 600, height: 120 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed', gap: 10 },
      },
    },
  });
  graph.batchUpdate(() => {
    graph.addNode(frame);
    for (let index = 0; index < childCount; index++)
      graph.addNode(
        createTestNode('rect', {
          transform: { x: index * 30, y: 0, width: 20, height: 20 },
        }),
        frame.id,
      );
  });
  return { graph, frame };
}

describe('Auto Layout spacing chrome work per pointer move', () => {
  afterEach(() => vi.mocked(Layout.resolveFlexLayout).mockClear());

  it.each(['selected', 'hovered'] as const)(
    'solves a %s frame once while nothing it reads changes',
    (role) => {
      const { graph, frame } = scene(12);
      const { ctx } = makeHarness(graph);
      const target = { kind: 'node' as const, nodeId: frame.id };
      if (role === 'selected') ctx.state.select([target]);
      else ctx.state.setHovered(target);
      const solve = vi.mocked(Layout.resolveFlexLayout);
      solve.mockClear();

      const first = resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 });
      expect(first).not.toBeNull();
      for (let x = 151; x < 191; x++)
        resolveAutoLayoutCanvasState(ctx, { x, y: 80 });
      expect(solve).toHaveBeenCalledTimes(1);

      // An agent writing elsewhere on the page changes nothing it reads.
      for (let index = 0; index < 50; index++) {
        graph.addNode(
          createTestNode('rect', {
            transform: { x: 2000 + index, y: 2000, width: 10, height: 10 },
          }),
        );
        resolveAutoLayoutCanvasState(ctx, { x: 160, y: 80 });
      }
      expect(solve).toHaveBeenCalledTimes(1);

      // A change to a child it reads is followed.
      const childId = graph.getChildIds(frame.id)[0]!;
      graph.updateComponent(childId, 'transform', { width: 40 });
      const updated = resolveAutoLayoutCanvasState(ctx, { x: 160, y: 80 });
      expect(solve).toHaveBeenCalledTimes(2);
      if (role === 'hovered')
        expect(updated?.childQuads[0]?.[1].x).toBe(140);
      else expect(updated?.geometry).not.toEqual(first?.geometry);
    },
  );
});
