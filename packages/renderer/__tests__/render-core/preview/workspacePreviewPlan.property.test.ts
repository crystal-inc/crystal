import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { createWorkspacePreviewPlan } from '@repo/renderer/render-core/preview/workspacePreviewPlan';

const width = 960;
const height = 600;
const fillRatio = 0.8;
const maxScale = 100;
const epsilon = 1e-5;

const finiteRect = fc.record({
  x: fc.integer({ min: -1_000_000_000_000, max: 1_000_000_000_000 }),
  y: fc.integer({ min: -1_000_000_000_000, max: 1_000_000_000_000 }),
  width: fc.integer({ min: 0, max: 1_000_000 }),
  height: fc.integer({ min: 0, max: 1_000_000 }),
});

function transform(plan: ReturnType<typeof createWorkspacePreviewPlan>, x: number, y: number) {
  return {
    x: x * plan.viewport.scale + plan.viewport.x,
    y: y * plan.viewport.scale + plan.viewport.y,
  };
}

describe('createWorkspacePreviewPlan properties', () => {
  it('I-P1: finite non-empty bounds are centered and fully visible after framing', () => {
    fc.assert(
      fc.property(fc.array(finiteRect, { minLength: 1, maxLength: 6 }), (rects) => {
        const graph = createStandaloneSceneGraph();
        for (const rect of rects) {
          graph.addNode(createNode('rect', { transform: { ...rect, rotation: 0 } }));
        }

        const plan = createWorkspacePreviewPlan({ graph, width, height, fillRatio, maxScale, background: '#000' });
        const bounds = plan.contentBounds;
        expect(bounds).not.toBeNull();
        expect(Number.isFinite(plan.viewport.x)).toBe(true);
        expect(Number.isFinite(plan.viewport.y)).toBe(true);
        expect(Number.isFinite(plan.viewport.scale)).toBe(true);

        const nonNullBounds = bounds!;
        const corners = [
          transform(plan, nonNullBounds.x, nonNullBounds.y),
          transform(plan, nonNullBounds.x + nonNullBounds.width, nonNullBounds.y),
          transform(plan, nonNullBounds.x, nonNullBounds.y + nonNullBounds.height),
          transform(plan, nonNullBounds.x + nonNullBounds.width, nonNullBounds.y + nonNullBounds.height),
        ];
        for (const corner of corners) {
          expect(corner.x).toBeGreaterThanOrEqual(-epsilon);
          expect(corner.x).toBeLessThanOrEqual(width + epsilon);
          expect(corner.y).toBeGreaterThanOrEqual(-epsilon);
          expect(corner.y).toBeLessThanOrEqual(height + epsilon);
        }

        const left = corners[0].x;
        const right = width - corners[1].x;
        const top = corners[0].y;
        const bottom = height - corners[2].y;
        expect(corners[1].x - corners[0].x).toBeLessThanOrEqual(width * fillRatio + epsilon);
        expect(corners[2].y - corners[0].y).toBeLessThanOrEqual(height * fillRatio + epsilon);
        if (plan.viewport.scale < maxScale - epsilon) {
          expect(Math.abs(left - right)).toBeLessThanOrEqual(epsilon);
          expect(Math.abs(top - bottom)).toBeLessThanOrEqual(epsilon);
        }
      }),
      { numRuns: 200 },
    );
  });
});
