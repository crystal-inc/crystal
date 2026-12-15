import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { applyOpToLocalScene } from '@repo/workspace/operations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';

/**
 * Shift+A on a frame, end to end through the real commit (inference, flow
 * re-ordering, solver, materialization): for evenly spaced, edge-aligned
 * children NOTHING moves, whatever the layer order and wherever the frame is
 * nested, and the live preview shows exactly what the commit writes.
 */

const TOLERANCE = 1e-6;

const scenarioArb = fc
  .record({
    direction: fc.constantFrom('horizontal' as const, 'vertical' as const),
    count: fc.integer({ min: 1, max: 4 }),
    main: fc.integer({ min: 4, max: 80 }),
    cross: fc.array(fc.integer({ min: 4, max: 80 }), {
      minLength: 4,
      maxLength: 4,
    }),
    gap: fc.integer({ min: 0, max: 30 }),
    insets: fc.array(fc.integer({ min: 0, max: 40 }), {
      minLength: 4,
      maxLength: 4,
    }),
    // The host sits in a translated (and possibly rotated) outer frame.
    outer: fc.option(
      fc.record({
        x: fc.integer({ min: -200, max: 200 }),
        y: fc.integer({ min: -200, max: 200 }),
        rotation: fc.constantFrom(0, 30, 90),
      }),
      { nil: null },
    ),
  })
  .chain((scenario) =>
    fc.tuple(
      fc.constant(scenario),
      fc.shuffledSubarray(
        Array.from({ length: scenario.count }, (_, i) => i),
        { minLength: scenario.count, maxLength: scenario.count },
      ),
    ),
  );

describe('add auto layout (Shift+A) invariants', () => {
  it.prop([scenarioArb], { numRuns: 40 })(
    'evenly spaced, top/left-aligned children never move, and preview equals commit',
    async ([s, layerOrder]) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `al-invariants-${crypto.randomUUID()}`,
      });
      try {
        const page = doc.getPages()[0]!;
        const graph = page.sceneGraph;
        const horizontal = s.direction === 'horizontal';
        const [mainStart, mainEnd, crossStart, crossEnd] = s.insets as [
          number,
          number,
          number,
          number,
        ];
        const lane = Math.max(...s.cross.slice(0, s.count));
        const boxes = Array.from({ length: s.count }, (_, i) => {
          const along = mainStart + i * (s.main + s.gap);
          return horizontal
            ? { x: along, y: crossStart, width: s.main, height: s.cross[i]! }
            : { x: crossStart, y: along, width: s.cross[i]!, height: s.main };
        });
        const mainExtent =
          mainStart + s.count * s.main + (s.count - 1) * s.gap + mainEnd;
        const crossExtent = crossStart + lane + crossEnd;

        let parentId: string | undefined;
        if (s.outer) {
          const outer = createNode('frame', {
            transform: { ...s.outer, width: 600, height: 600 },
          });
          graph.addNode(outer);
          parentId = outer.id;
        }
        const host = createNode('frame', {
          transform: {
            x: 20,
            y: 30,
            width: horizontal ? mainExtent : crossExtent,
            height: horizontal ? crossExtent : mainExtent,
          },
        });
        graph.addNode(host, parentId);
        const children = layerOrder.map((index) => {
          const child = createNode('rect', { transform: boxes[index]! });
          graph.addNode(child, host.id);
          return { index, id: child.id };
        });
        const byIndex = [...children].sort((a, b) => a.index - b.index);
        const before = byIndex.map(({ id }) => getNodeWorldBounds(graph, id));
        const hostBefore = getNodeWorldBounds(graph, host.id);

        const preview = new LocalScene(graph);
        applyOpToLocalScene(
          { kind: 'applyAutoLayout', input: { nodeIds: [host.id] } },
          preview.forOwner('test'),
          graph,
        );
        const previewLayout = preview.getEffectiveNode(host.id)!.components
          .children?.flexLayout;
        const previewOrder = [...preview.getEffectiveChildIds(host.id)];

        const result = await applyAutoLayout(
          { nodeIds: [host.id] },
          { doc, page, graph },
        );
        expect(result.ok).toBe(true);

        // Preview == commit: same layout, same flow order.
        expect(previewLayout).toEqual(
          graph.getNode(host.id)!.components.children?.flexLayout,
        );
        expect(previewOrder).toEqual([...graph.getChildIds(host.id)]);
        // On-screen order is the flow order.
        expect([...graph.getChildIds(host.id)]).toEqual(
          byIndex.map(({ id }) => id),
        );

        // Nothing moved.
        for (const [field, value] of Object.entries(hostBefore))
          expect(
            Math.abs(getNodeWorldBounds(graph, host.id)[field as 'x'] - value),
          ).toBeLessThanOrEqual(TOLERANCE);
        byIndex.forEach(({ id }, i) => {
          const after = getNodeWorldBounds(graph, id);
          for (const field of ['x', 'y', 'width', 'height'] as const)
            expect(
              Math.abs(after[field] - before[i]![field]),
            ).toBeLessThanOrEqual(TOLERANCE);
        });
      } finally {
        doc.destroy();
      }
    },
  );
});
