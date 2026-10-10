import { createNode } from '@repo/engine/nodes';
import { createDevWorkTimingRecorder, type DevWorkTiming } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { bootEditor } from '../src/boot/bootEditor';
import { runScript } from '../src/script/runScript';

/** Actual product dispatch, preview and workspace commit; no raster/IPC timing claim. */
async function drag(record: boolean, count: number, fractional: boolean) {
  const editor = await bootEditor({
    workspaceId: 'drag-work-timing',
    width: 1200,
    height: 800,
    dpr: 1,
  });
  const recorder = record ? createDevWorkTimingRecorder() : null;
  try {
    const graph = editor.doc.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      for (let i = 0; i < count; i++) {
        const node = createNode('rect');
        node.id = `rect-${i}`;
        node.components.transform = {
          ...node.components.transform,
          x: 20 + (i % (count === 10_000 ? 100 : 40)) * 20,
          y: 20 + Math.floor(i / (count === 10_000 ? 100 : 40)) * 20,
          width: 12,
          height: 12,
        };
        graph.addNode(node);
      }
    });
    editor.setViewport({ x: 0, y: 0, scale: count === 10_000 ? 0.25 : 1 });
    editor.flushFrames(5);
    await runScript(editor, {
      id: 'drag-work-timing',
      scene: 'diagnostic',
      steps: [
        {
          kind: 'pointer',
          phase: 'select',
          from: [1190, 790],
          to: [0, 0],
          steps: 2,
        },
      ],
    });
    expect(editor.selectionCount()).toBe(count);
    recorder?.drain();
    await runScript(editor, {
      id: 'drag-work-timing',
      scene: 'diagnostic',
      steps: [
        {
          kind: 'pointer',
          phase: 'drag',
          from: [206, 86],
          to: fractional ? [246.137, 126.137] : [246, 126],
          steps: 8,
          expectSelectionCount: count,
        },
        { kind: 'settle', phase: 'settle', maxFrames: 20 },
      ],
    });
    const final = [...graph.getAllNodes()].map(([id, node]) => [
      id,
      node.components.transform,
    ]);
    return { final, batch: recorder?.drain(), counts: { ...editor.counts } };
  } finally {
    recorder?.dispose();
    await editor.destroy();
  }
}

describe('large drag work timing', () => {
  it.each([
    { count: 400, fractional: false },
    { count: 400, fractional: true },
    { count: 10_000, fractional: false },
    { count: 10_000, fractional: true },
  ])(
    '$count selected, fractional=$fractional: captures the batched drag without changing document or host work',
    async ({ count, fractional }) => {
      const unmeasured = await drag(false, count, fractional);
      const measured = await drag(true, count, fractional);
      expect(measured.final).toEqual(unmeasured.final);
      expect(measured.counts).toEqual(unmeasured.counts);
      expect(measured.counts.modifierPushes).toBe(8);
      expect(measured.counts.modifierIds).toBe(count);
      expect(measured.batch?.dropped).toBe(0);
      const spans = measured.batch!.spans;
      const stages = new Set(spans.map(({ stage }) => stage));
      for (const stage of [
        'input.dispatch',
        'drag.begin',
        'drag.sample',
        'drag.plan',
        'drag.prepare-translation',
        'drag.project-translation',
        'preview.snapshot',
        'preview.publish-presence',
        'live-edit.commit-elapsed',
        'live-edit.apply-sync',
        'action-queue.wait',
        'atomic.body-sync',
        'atomic.commit',
        'yjs.transaction',
        'yjs.write-body',
        'scene.scan-events',
        'scene.shadow-rebuild',
        'scene.hooks',
        'scene.notify-subscribers',
      ])
        expect(stages.has(stage), `missing ${stage}`).toBe(true);
      expect(
        spans.some(
          (span) =>
            span.stage === 'drag.sample' && span.details.roots === count,
        ),
      ).toBe(true);
      expect(stages.has('bridge.apply-prepared-translation')).toBe(true);
      expect(stages.has('bridge.resolve-overrides')).toBe(false);
      expect(stages.has('bridge.find-group')).toBe(false);
      expect(stages.has('bridge.diff-and-submit')).toBe(false);
      for (const span of spans) {
        expect(Number.isFinite(span.durationMs)).toBe(true);
        expect(span.durationMs).toBeGreaterThanOrEqual(0);
      }
      // Per-node Yjs calls belong to the one outer write body, not 400 timers.
      expect(
        spans.filter((span) => span.stage === 'yjs.transaction'),
      ).toHaveLength(1);
      const transaction = spans.find(
        (span) => span.stage === 'yjs.transaction',
      )!;
      const write = spans.find((span) => span.stage === 'yjs.write-body')!;
      const observer = spans.find((span) => span.stage === 'scene.observer')!;
      expect(write.parentId).toBe(transaction.id);
      expect(observer.parentId).toBe(transaction.id);
      expect(
        spans.filter((span: DevWorkTiming) => span.stage === 'preview.snapshot')
          .length,
      ).toBeLessThan(20);
    },
    30_000,
  );
});
