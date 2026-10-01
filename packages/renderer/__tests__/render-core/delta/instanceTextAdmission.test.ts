/**
 * Instance occurrence text is measured while a delta is ENCODED, under one
 * 4 KiB admission ledger per wire batch. An agent writes a design as one
 * update — component sets plus many instances whose text is overridden — so a
 * single batch can carry far more than one budget of occurrence text. These
 * tests drive the serializer the way the engine's frame loop does and assert
 * that every instance ends up sized from its own text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTestComponentIndex,
  type createStandaloneSceneGraph,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics';
import {
  BoxMirror,
  cardDesign,
  overrideProvider,
} from './_instanceTextDesign';

afterEach(() => setActiveTextLayoutMetricsProvider(null));

/**
 * The engine's push loop: a bulk, then one incremental delta per frame for as
 * long as the serializer still owes instances a re-encode.
 */
function pushUntilSettled(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
) {
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components: createTestComponentIndex(graph),
    });
  const mirror = new BoxMirror();
  mirror.apply(serializer.serializeBulk());
  let frames = 0;
  while (serializer.pendingInstanceTextIds().length > 0) {
    mirror.apply(serializer.serializeIncremental());
    frames += 1;
    if (frames > 100) throw new Error('never went back to sleep');
  }
  const box = (id: string) => mirror.get(serializer.internedId(id));
  return { box, frames };
}

describe('instance occurrence text beyond one wire batch', () => {
  it('sizes every instance of a one-update design, not just the first 4 KiB', () => {
    const { graph, instanceIds } = cardDesign(60);
    const requests = overrideProvider();
    const { box, frames } = pushUntilSettled(graph);

    const unsized = instanceIds.filter((id) => {
      const shape = box(id);
      return shape?.w !== 130 || shape.h !== 30;
    });
    expect(unsized).toEqual([]);
    // Each occurrence is laid out once; ~13.6 KiB settles in a handful of
    // batches rather than one per instance.
    expect(requests.filter((r) => r.nodeId.startsWith('instance-'))).toHaveLength(60);
    expect(frames).toBeLessThanOrEqual(4);
  });

  it('settles instances inside a hugging column, whose layout re-reads every sibling', () => {
    const { graph, instanceIds, columnId } = cardDesign(60, { inColumn: true });
    overrideProvider();
    const { box } = pushUntilSettled(graph);

    expect(
      instanceIds.filter((id) => box(id)?.w !== 130 || box(id)?.h !== 30),
    ).toEqual([]);
    expect(box(columnId!)).toEqual({ w: 130, h: 60 * 30 });
  });

  it('keeps an oversized override at its source box without holding back the rest', () => {
    const { graph, instanceIds } = cardDesign(60, {
      overrideFor: (index) =>
        index === 0
          ? `override ${'x'.repeat(10_000)}`
          : `Card ${index} — ${'override '.repeat(15)}`,
    });
    overrideProvider();
    const { box } = pushUntilSettled(graph);

    const [huge, ...rest] = instanceIds;
    expect(rest.filter((id) => box(id)?.w !== 130)).toEqual([]);
    // Too large for any single measurement: the source label's 20 × 10 hugged.
    expect(box(huge!)).toEqual({ w: 30, h: 20 });
  });
});
