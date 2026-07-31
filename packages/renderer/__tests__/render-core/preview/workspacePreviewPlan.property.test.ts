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

const coordinate = fc.integer({ min: -1_000_000_000_000, max: 1_000_000_000_000 });
const dimension = fc.integer({ min: 0, max: 1_000_000 });
const positiveDimension = fc.integer({ min: 1, max: 1_000_000 });

// Every generated node contributes a non-zero visual axis; this matches the
// planner's intentional exclusion of completely degenerate 0×0 bounds.
const finiteContentRect = fc.oneof(
  fc.record({ x: coordinate, y: coordinate, width: positiveDimension, height: dimension }),
  fc.record({ x: coordinate, y: coordinate, width: dimension, height: positiveDimension }),
);

function transform(plan: ReturnType<typeof createWorkspacePreviewPlan>, x: number, y: number) {
  return {
    x: x * plan.viewport.scale + plan.viewport.x,
    y: y * plan.viewport.scale + plan.viewport.y,
  };
}

function screenTolerance(
  plan: ReturnType<typeof createWorkspacePreviewPlan>,
  bounds: NonNullable<ReturnType<typeof createWorkspacePreviewPlan>['contentBounds']>,
): number {
  const magnitude = Math.max(
    1,
    Math.abs(plan.viewport.x),
    Math.abs(plan.viewport.y),
    Math.abs(bounds.x * plan.viewport.scale),
    Math.abs((bounds.x + bounds.width) * plan.viewport.scale),
    Math.abs(bounds.y * plan.viewport.scale),
    Math.abs((bounds.y + bounds.height) * plan.viewport.scale),
  );
  // A few ULPs at the largest addend leaves room for world→screen cancellation
  // (±1e12 world coordinates × a capped scale), while remaining below 1px.
  return Number.EPSILON * magnitude * 16;
}

describe('createWorkspacePreviewPlan properties', () => {
  it('I-P1: finite non-empty bounds are centered and fully visible after framing', () => {
    fc.assert(
      fc.property(fc.array(finiteContentRect, { minLength: 1, maxLength: 6 }), (rects) => {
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
        const tolerance = screenTolerance(plan, nonNullBounds);
        const corners = [
          transform(plan, nonNullBounds.x, nonNullBounds.y),
          transform(plan, nonNullBounds.x + nonNullBounds.width, nonNullBounds.y),
          transform(plan, nonNullBounds.x, nonNullBounds.y + nonNullBounds.height),
          transform(plan, nonNullBounds.x + nonNullBounds.width, nonNullBounds.y + nonNullBounds.height),
        ];
        for (const corner of corners) {
          expect(corner.x).toBeGreaterThanOrEqual(-tolerance);
          expect(corner.x).toBeLessThanOrEqual(width + tolerance);
          expect(corner.y).toBeGreaterThanOrEqual(-tolerance);
          expect(corner.y).toBeLessThanOrEqual(height + tolerance);
        }

        const topLeft = corners[0]!;
        const topRight = corners[1]!;
        const bottomLeft = corners[2]!;
        const left = topLeft.x;
        const right = width - topRight.x;
        const top = topLeft.y;
        const bottom = height - bottomLeft.y;
        expect(topRight.x - topLeft.x).toBeLessThanOrEqual(
          width * fillRatio + tolerance,
        );
        expect(bottomLeft.y - topLeft.y).toBeLessThanOrEqual(
          height * fillRatio + tolerance,
        );
        if (plan.viewport.scale < maxScale - epsilon) {
          expect(Math.abs(left - right)).toBeLessThanOrEqual(tolerance);
          expect(Math.abs(top - bottom)).toBeLessThanOrEqual(tolerance);
        }
      }),
      { numRuns: 200 },
    );
  });
});
