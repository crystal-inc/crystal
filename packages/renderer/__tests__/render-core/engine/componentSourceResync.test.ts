import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SOURCE_DESIGN,
  firstDifference,
  flushFrames,
  stubFrames,
  twinEngines,
  type SourceOp,
} from './invariants/_componentSourceEngines';

beforeEach(() => stubFrames());
afterEach(() => vi.unstubAllGlobals());

/** Run `ops`, then settle; every frame the two engines must agree. */
async function run(
  twins: Awaited<ReturnType<typeof twinEngines>>,
  ops: readonly SourceOp[],
): Promise<string[]> {
  const differences: string[] = [];
  for (const op of ops) {
    await twins.apply(op);
    for (let frame = 0; frame < 3; frame++) {
      flushFrames(1);
      const difference = firstDifference(twins.targeted, twins.oracle);
      if (difference) differences.push(`${op.kind} f${frame}: ${difference}`);
    }
  }
  return differences;
}

describe('a component source changing on the active page', () => {
  it('keeps auto-layout reorder and free variant drags on their committed mirror boxes', async () => {
    const twins = await twinEngines();
    try {
      flushFrames(2);
      const { family, free } = SOURCE_DESIGN;
      expect(await run(twins, [{ kind: 'paste' }])).toEqual([]);
      const { doc, pageId, probe } = twins.targeted;
      const graph = doc.getPage(pageId)!.sceneGraph;
      const freeTransforms = () =>
        [free.setId, ...free.variantIds, ...free.instanceIds].map((id) => ({
          authored: { ...graph.getNode(id)!.components.transform },
          effective: {
            ...probe.context().localScene!.getEffectiveNode(id)!.components
              .transform,
          },
        }));
      const freeBefore = freeTransforms();

      expect(
        await run(twins, [
          { kind: 'move', variant: 1, to: 0 },
          { kind: 'move', variant: 1, to: 2 },
        ]),
      ).toEqual([]);
      // The next drag starts from the committed mirror box of its variant.
      for (const id of family.variantIds) {
        const effective = probe.context().localScene!.getEffectiveNode(id)!
          .components.transform;
        const projected = probe.serializer().projectedTransform(id);
        if (projected) {
          expect([projected.x, projected.y]).toEqual([
            effective.x,
            effective.y,
          ]);
        }
      }

      // Reordering a separate set must leave the free family's starting boxes
      // intact before its first authored drag.
      expect(freeTransforms()).toEqual(freeBefore);
      expect(
        await run(twins, [
          { kind: 'drag', variant: 1, dx: -200, dy: -60 },
          { kind: 'drag', variant: 1, dx: 40, dy: 15 },
          { kind: 'drag', variant: 0, dx: 300, dy: 90 },
          { kind: 'undo' },
          { kind: 'redo' },
        ]),
      ).toEqual([]);
    } finally {
      await twins.destroy();
    }
  });

  it('a variant child resize reflows its instances, nested ones included, without a whole-scene resync', async () => {
    const twins = await twinEngines();
    flushFrames(2);
    await run(twins, [{ kind: 'paste' }]);
    const { probe } = twins.targeted;
    const projections = probe.projections.length;
    const wakes = probe.wakes.length;
    expect(
      await run(twins, [
        { kind: 'resize', variant: 0, width: 90 },
        { kind: 'undo' },
        { kind: 'redo' },
      ]),
    ).toEqual([]);
    expect(probe.projections.slice(projections)).not.toContain('full');
    expect(probe.wakes.slice(wakes)).not.toContain('resource-push');
    const instance = SOURCE_DESIGN.family.instanceIds[0]!;
    const box = probe.context().localScene!.getEffectiveNode(instance)!
      .components.transform;
    // 6 + 24 (nested icon) + 8 + 90 + 6, with the nested icon re-derived.
    expect(box.width).toBe(134);
    await twins.destroy();
  });

  it('a cross-page source edit re-derives only its consumers', async () => {
    const twins = await twinEngines();
    flushFrames(2);
    await run(twins, [{ kind: 'paste' }]);
    const { probe } = twins.targeted;
    const projections = probe.projections.length;
    const wakes = probe.wakes.length;
    // The active page's graph does not change: the consumer must not resume
    // the box it derived from the previous source.
    expect(
      await run(twins, [
        { kind: 'library', width: 60 },
        { kind: 'library', width: 61 },
      ]),
    ).toEqual([]);
    expect(probe.projections.slice(projections)).not.toContain('full');
    expect(new Set(probe.wakes.slice(wakes))).toEqual(
      new Set(['component-source']),
    );
    const box = probe
      .context()
      .localScene!.getEffectiveNode(SOURCE_DESIGN.libraryInstanceId)!.components
      .transform;
    expect(box.width).toBe(73);
    await twins.destroy();
  });
});
