import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { getVisibleContentBounds } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { workspacePreviewViewport } from '@/features/workspace-preview/generation/workspacePreviewViewport';

const framing = { width: 960, height: 600, fillRatio: 0.8, maxScale: 2 };

const centreOf = (
  viewport: ReturnType<typeof workspacePreviewViewport>,
  bounds: NonNullable<ReturnType<typeof getVisibleContentBounds>>,
) => ({
  x: (bounds.x + bounds.width / 2) * viewport.scale + viewport.x,
  y: (bounds.y + bounds.height / 2) * viewport.scale + viewport.y,
});

describe('workspacePreviewViewport', () => {
  it.each([
    ['a missing page', null],
    ['a page with no content', createStandaloneSceneGraph()],
  ])('parks the camera mid-tile for %s', (_label, graph) => {
    expect(workspacePreviewViewport(graph, framing)).toEqual({
      x: framing.width / 2,
      y: framing.height / 2,
      scale: 1,
    });
  });

  it('centres the page content in the tile', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: -400, y: 120, width: 300, height: 200, rotation: 0 },
      }),
    );

    const viewport = workspacePreviewViewport(graph, framing);
    const bounds = getVisibleContentBounds(graph)!;

    expect(centreOf(viewport, bounds)).toEqual({
      x: framing.width / 2,
      y: framing.height / 2,
    });
  });

  it('caps the fit so a nearly-empty page is framed, not magnified', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 2, height: 2, rotation: 0 },
      }),
    );

    expect(workspacePreviewViewport(graph, framing).scale).toBe(framing.maxScale);
  });

  it('shrinks without a floor so an oversized page still fits', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 4_000_000, height: 10, rotation: 0 },
      }),
    );

    const viewport = workspacePreviewViewport(graph, framing);
    const bounds = getVisibleContentBounds(graph)!;

    expect(viewport.scale).toBeLessThan(0.001);
    expect(bounds.width * viewport.scale).toBeLessThanOrEqual(
      framing.width * framing.fillRatio,
    );
  });

  it('frames the page independently of how the content is nested', () => {
    const flat = createStandaloneSceneGraph();
    flat.addNode(
      createNode('rect', {
        transform: { x: 40, y: 40, width: 100, height: 60, rotation: 0 },
      }),
    );

    const nested = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 40, y: 40, width: 100, height: 60, rotation: 0 },
    });
    nested.addNode(frame);
    nested.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
      }),
      frame.id,
    );

    expect(workspacePreviewViewport(nested, framing)).toEqual(
      workspacePreviewViewport(flat, framing),
    );
  });
});
