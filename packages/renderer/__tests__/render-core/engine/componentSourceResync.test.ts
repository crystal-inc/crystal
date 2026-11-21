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
  it('pasted auto-layout set: a second variant drag starts from its committed slot', async () => {
    const twins = await twinEngines();
    flushFrames(2);
    const { family } = SOURCE_DESIGN;
    expect(
      await run(twins, [
        { kind: 'paste' },
        { kind: 'move', variant: 1, to: 0 },
        { kind: 'move', variant: 1, to: 2 },
      ]),
    ).toEqual([]);
    // The drag base box is the mirror's: it must be where the variant now sits.
    const { probe } = twins.targeted;
    for (const id of family.variantIds) {
      const effective = probe
        .context()
        .localScene!.getEffectiveNode(id)!.components.transform;
      const projected = probe.serializer().projectedTransform(id);
      if (projected) expect([projected.x, projected.y]).toEqual([effective.x, effective.y]);
    }
    await twins.destroy();
  });

  it('a freely placed variant dragged twice keeps its committed box on the mirror', async () => {
    const twins = await twinEngines();
    flushFrames(2);
    expect(
      await run(twins, [
        { kind: 'paste' },
        { kind: 'drag', variant: 1, dx: -200, dy: -60 },
        { kind: 'drag', variant: 1, dx: 40, dy: 15 },
        { kind: 'drag', variant: 0, dx: 300, dy: 90 },
        { kind: 'undo' },
        { kind: 'redo' },
      ]),
    ).toEqual([]);
    await twins.destroy();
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
      .localScene!.getEffectiveNode(SOURCE_DESIGN.libraryInstanceId)!
      .components.transform;
    expect(box.width).toBe(73);
    await twins.destroy();
  });
});
