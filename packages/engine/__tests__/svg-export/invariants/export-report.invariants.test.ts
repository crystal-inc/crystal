import { it, fc } from '@fast-check/vitest';
import { expect, describe } from 'vitest';
import type { RGBA } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';
import { serializeNodeToSvg } from '../../../src/svg-export/serialize';
import type { ExportElementOutcome, ExportReport } from '../../../src/export';

const rgbaArb: fc.Arbitrary<RGBA> = fc.record({
  r: fc.float({ min: 0, max: 1, noNaN: true }),
  g: fc.float({ min: 0, max: 1, noNaN: true }),
  b: fc.float({ min: 0, max: 1, noNaN: true }),
  a: fc.float({ min: 0, max: 1, noNaN: true }),
});

const stopsArb = fc.array(
  fc.record({
    id: fc.uuid(),
    position: fc.float({ min: 0, max: 1, noNaN: true }),
    color: rgbaArb,
  }),
  { minLength: 2, maxLength: 5 },
);

const hasOmitted = (report: ExportReport, code: string): boolean =>
  report.outcomes.some(
    (o): o is Extract<ExportElementOutcome, { kind: 'omitted' }> =>
      o.kind === 'omitted' && o.reason.code === code,
  );

describe('never-silent invariant', () => {
  it.prop([stopsArb])(
    'an angular-gradient fill always yields an omitted angular-gradient-flattened outcome',
    (stops) => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        fills: {
          fills: [
            {
              paint: {
                type: 'angular-gradient',
                stops,
                center: { x: 0.5, y: 0.5 },
                angle: 0,
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      });
      graph.addNode(rect);

      const { report } = serializeNodeToSvg(graph, rect.id);
      expect(hasOmitted(report, 'angular-gradient-flattened')).toBe(true);
    },
  );

  it.prop([fc.float({ min: 0, max: 50, noNaN: true })])(
    'a backgroundBlur effect always yields an omitted backdrop-unsupported outcome',
    (radius) => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        effects: {
          effects: [{ type: 'backgroundBlur', visible: true, radius }],
        },
      });
      graph.addNode(rect);

      const { report } = serializeNodeToSvg(graph, rect.id);
      expect(hasOmitted(report, 'backdrop-unsupported')).toBe(true);
    },
  );
});
