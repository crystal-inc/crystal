import { afterEach, beforeEach, expect, vi } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  firstDifference,
  flushFrames,
  stubFrames,
  twinEngines,
  type SourceOp,
} from './_componentSourceEngines';

beforeEach(() => stubFrames());
afterEach(() => vi.unstubAllGlobals());

const op: fc.Arbitrary<SourceOp> = fc.oneof(
  fc.record({
    kind: fc.constant('move' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    to: fc.integer({ min: 0, max: 2 }),
  }),
  fc.record({
    kind: fc.constant('resize' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    width: fc.integer({ min: 4, max: 120 }),
  }),
  fc.record({
    kind: fc.constant('drag' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    dx: fc.integer({ min: -300, max: 300 }),
    dy: fc.integer({ min: -100, max: 100 }),
  }),
  fc.record({
    kind: fc.constant('library' as const),
    width: fc.integer({ min: 4, max: 120 }),
  }),
  fc.constant({ kind: 'undo' as const }),
  fc.constant({ kind: 'redo' as const }),
  fc.constant({ kind: 'paste' as const }),
);

/**
 * A component source edit re-derives exactly its consumers. Oracle: the same
 * edits on an engine that resyncs the whole scene on every component index
 * change. After every frame both agree on the decoded mirror, each node's
 * projected (drag base) transform, effective boxes, private derived geometry
 * and the spatial index; the targeted engine never projects the whole scene.
 */
it.prop(
  [fc.array(op, { minLength: 1, maxLength: 8 }), fc.boolean()],
  { numRuns: 24 },
)(
  'targeted component source invalidation matches a whole-scene resync',
  async (ops, publish) => {
    // Unpublished: derived geometry stays private to the engine.
    const twins = await twinEngines(publish);
    try {
      flushFrames(2);
      await twins.apply({ kind: 'paste' });
      flushFrames(2);
      const { probe } = twins.targeted;
      const projections = probe.projections.length;
      for (const next of ops) {
        await twins.apply(next);
        for (let frame = 0; frame < 3; frame++) {
          flushFrames(1);
          expect(firstDifference(twins.targeted, twins.oracle)).toBeNull();
        }
      }
      expect(probe.projections.slice(projections)).not.toContain('full');
    } finally {
      await twins.destroy();
    }
  },
);
