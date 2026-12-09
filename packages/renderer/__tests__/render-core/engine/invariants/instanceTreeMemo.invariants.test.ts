import { afterEach, beforeEach, expect, vi } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import type { SceneGraph } from '@repo/engine/scene';
import {
  applySourceOp,
  firstDifference,
  flushFrames,
  openProbeDoc,
  probeEngine,
  SOURCE_DESIGN,
  stubFrames,
  type ProbeSide,
  type SourceOp,
} from './_componentSourceEngines';

beforeEach(() => stubFrames());
afterEach(() => vi.unstubAllGlobals());

type Op =
  | SourceOp
  | {
      readonly kind: 'switch';
      readonly instance: number;
      readonly variant: number;
    };

const op: fc.Arbitrary<Op> = fc.oneof(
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
  fc.record({
    kind: fc.constant('switch' as const),
    instance: fc.integer({ min: 0, max: 1 }),
    variant: fc.integer({ min: 0, max: 1 }),
  }),
  fc.constant({ kind: 'undo' as const }),
  fc.constant({ kind: 'redo' as const }),
);

async function apply(side: ProbeSide, next: Op): Promise<void> {
  if (next.kind !== 'switch') return applySourceOp(side, next);
  const graph = side.doc.getPage(side.pageId)!.sceneGraph as SceneGraph;
  const family = SOURCE_DESIGN.family;
  const id = family.instanceIds[next.instance]!;
  if (!graph.getNode(id)) return;
  await side.doc.atomic('Switch variant', () =>
    graph.updateComponent(id, 'instance', {
      componentSetId: family.setId,
      variantId: family.variantIds[next.variant]!,
    }),
  );
}

/**
 * Sharing instance resolutions between Scene Geometry, the spatial index and
 * the serializer changes nothing they produce. Oracle: the same edits on an
 * engine whose readers each walk every instance themselves. After every frame
 * both agree on the decoded mirror, projected transforms, effective boxes,
 * private derived geometry and the spatial index.
 */
it.prop([fc.array(op, { minLength: 1, maxLength: 8 }), fc.boolean()], {
  numRuns: 24,
})(
  'shared instance resolutions leave every frame unchanged',
  async (ops, publish) => {
    let reused = 0;
    const [shared, oracle] = await Promise.all(
      [true, false].map(async (memo) => {
        const opened = await openProbeDoc();
        const probe = probeEngine(opened.doc, opened.pageId, false, publish);
        const trees = probe.context().instanceTrees!;
        if (!memo) probe.context().instanceTrees = undefined;
        const lookup = trees.lookup.bind(trees);
        trees.lookup = (...args) => {
          const entry = lookup(...args);
          if (entry) reused += 1;
          return entry;
        };
        return { ...opened, probe };
      }),
    );
    try {
      flushFrames(2);
      await applySourceOp(shared!, { kind: 'paste' });
      await applySourceOp(oracle!, { kind: 'paste' });
      for (let frame = 0; frame < 3; frame++) {
        flushFrames(1);
        expect(firstDifference(shared!, oracle!)).toBeNull();
      }
      for (const next of ops) {
        await apply(shared!, next);
        await apply(oracle!, next);
        for (let frame = 0; frame < 3; frame++) {
          flushFrames(1);
          expect(firstDifference(shared!, oracle!)).toBeNull();
        }
      }
      // The readers did share: the property is not vacuous.
      expect(reused).toBeGreaterThan(0);
    } finally {
      for (const side of [shared!, oracle!]) side.probe.engine.destroy();
      await Promise.all([shared!.doc.destroy(), oracle!.doc.destroy()]);
    }
  },
);
