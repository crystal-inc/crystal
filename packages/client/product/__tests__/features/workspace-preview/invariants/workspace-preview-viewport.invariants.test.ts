import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { getVisibleContentBounds } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { workspacePreviewViewport } from '@/features/workspace-preview/generation/workspacePreviewViewport';
import {
  contentRect,
  framing,
  screenTolerance,
  toScreen,
} from './_previewFramingArbitraries';

describe('workspacePreviewViewport properties', () => {
  it.prop([fc.array(contentRect, { minLength: 1, maxLength: 6 })], {
    numRuns: 200,
  })('frames all visible content inside the tile', (rects) => {
    const graph = createStandaloneSceneGraph();
    for (const rect of rects) {
      graph.addNode(
        createNode('rect', { transform: { ...rect, rotation: 0 } }),
      );
    }

    const viewport = workspacePreviewViewport(graph, framing);
    const bounds = getVisibleContentBounds(graph);
    expect(bounds).not.toBeNull();
    expect(Number.isFinite(viewport.x)).toBe(true);
    expect(Number.isFinite(viewport.y)).toBe(true);
    expect(Number.isFinite(viewport.scale)).toBe(true);

    const tolerance = screenTolerance(viewport, bounds!);
    const corners = [
      toScreen(viewport, bounds!.x, bounds!.y),
      toScreen(viewport, bounds!.x + bounds!.width, bounds!.y),
      toScreen(viewport, bounds!.x, bounds!.y + bounds!.height),
      toScreen(viewport, bounds!.x + bounds!.width, bounds!.y + bounds!.height),
    ];
    for (const corner of corners) {
      expect(corner.x).toBeGreaterThanOrEqual(-tolerance);
      expect(corner.x).toBeLessThanOrEqual(framing.width + tolerance);
      expect(corner.y).toBeGreaterThanOrEqual(-tolerance);
      expect(corner.y).toBeLessThanOrEqual(framing.height + tolerance);
    }

    const [topLeft, topRight, bottomLeft] = corners as [
      { x: number; y: number },
      { x: number; y: number },
      { x: number; y: number },
    ];
    expect(topRight.x - topLeft.x).toBeLessThanOrEqual(
      framing.width * framing.fillRatio + tolerance,
    );
    expect(bottomLeft.y - topLeft.y).toBeLessThanOrEqual(
      framing.height * framing.fillRatio + tolerance,
    );

    // Below the cap the fit is exact, so the margins have to match on each axis.
    if (viewport.scale < framing.maxScale) {
      expect(
        Math.abs(topLeft.x - (framing.width - topRight.x)),
      ).toBeLessThanOrEqual(tolerance);
      expect(
        Math.abs(topLeft.y - (framing.height - bottomLeft.y)),
      ).toBeLessThanOrEqual(tolerance);
    }
  });

  it.prop([fc.array(contentRect, { minLength: 1, maxLength: 6 })], {
    numRuns: 200,
  })('is unchanged by hidden content anywhere on the page', (rects) => {
    const visibleOnly = createStandaloneSceneGraph();
    const withHidden = createStandaloneSceneGraph();
    for (const rect of rects) {
      const transform = { ...rect, rotation: 0 };
      visibleOnly.addNode(createNode('rect', { transform }));
      withHidden.addNode(createNode('rect', { transform }));
    }
    withHidden.addNode(
      createNode('rect', {
        transform: { x: 9e8, y: -9e8, width: 5000, height: 5000, rotation: 0 },
        appearance: { visible: false },
      }),
    );

    expect(workspacePreviewViewport(withHidden, framing)).toEqual(
      workspacePreviewViewport(visibleOnly, framing),
    );
  });
});
