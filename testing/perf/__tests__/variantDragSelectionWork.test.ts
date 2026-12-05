import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { getWorldTransform } from '@repo/engine/geometry';
import { createDevWorkTimingRecorder } from '@repo/shared';
import { bootEditor } from '../src/boot/bootEditor';
import { runScript } from '../src/script/runScript';

it.each([1, 5000])(
  'keeps source translation work bounded for %s selected variants',
  async (count) => {
    const editor = await bootEditor({
      workspaceId: 'variant-drag-diagnostic',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    const graph = editor.doc.getPages()[0]!.sceneGraph;
    const recorder = createDevWorkTimingRecorder();
    try {
      graph.batchUpdate(() => {
        for (let i = 0; i < count; i++) {
          graph.addNode({
            ...createNode('frame', {
              transform: {
                x: i === 0 ? 40 : 300 + (i % 100) * 20,
                y: i === 0 ? 40 : 300 + Math.floor(i / 100) * 20,
                width: i === 0 ? 100 : 12,
                height: i === 0 ? 100 : 12,
                rotation: 0,
              },
              componentSet: {
                defaultVariantId: `variant-${i}`,
                variantAxes: [],
              },
            }),
            id: `moving-${i}`,
          });
          graph.addNode(
            {
              ...createNode('frame', {
                transform: {
                  x: 0,
                  y: 0,
                  width: i === 0 ? 100 : 12,
                  height: i === 0 ? 100 : 12,
                  rotation: 0,
                },
                componentVariant: { coordinates: {} },
              }),
              id: `variant-${i}`,
            },
            `moving-${i}`,
          );
        }
      });
      const scale = count > 3 ? 0.5 : 1;
      editor.setViewport({ x: 0, y: 0, scale });
      editor.flushFrames(5);
      // A large arrival lands over several frames (renderer staging).
      for (let i = 0; i < 2000 && editor.pending() > 0; i += 1)
        editor.flushFrames(1);
      editor.select(
        Array.from({ length: count }, (_, i) =>
          nodeSceneTarget(`variant-${i}`),
        ),
      );
      editor.flushFrames(2);
      expect(editor.selectionCount()).toBe(count);
      const start = getWorldTransform(graph, 'variant-0');
      const from: [number, number] = [
        (start.x + 50) * scale,
        (start.y + 50) * scale,
      ];
      recorder.drain();
      editor.resetCounters();
      await runScript(editor, {
        id: 'drag',
        scene: 'diagnostic',
        steps: [
          {
            kind: 'pointer',
            phase: 'drag',
            from,
            to: [from[0] + 31, from[1] + 21],
            steps: 12,
            expectSelectionCount: count,
          },
          { kind: 'settle', phase: 'settle', maxFrames: 30 },
        ],
      });
      const spans = recorder.drain().spans;
      expect(spans.some((span) => span.stage === 'drag.sample')).toBe(true);
      expect(editor.counts.bulkCalls).toBe(0);
      expect(editor.counts.deltaRecords).toBeLessThanOrEqual(count * 16);
      // A position preview uses the existing compact wire operation instead of
      // repeatedly encoding the complete style/layout of every source wrapper.
      expect(editor.counts.deltaBytes).toBeLessThan(count * 1000);
      expect(editor.selectionCount()).toBe(count);
      for (let i = 0; i < count; i++) {
        const world = getWorldTransform(graph, `variant-${i}`);
        expect(world.x).toBeCloseTo(
          (i === 0 ? 40 : 300 + (i % 100) * 20) + 31 / scale,
          6,
        );
        expect(world.y).toBeCloseTo(
          (i === 0 ? 40 : 300 + Math.floor(i / 100) * 20) + 21 / scale,
          6,
        );
        expect(graph.getNode(`variant-${i}`)?.parentId).toBe(`moving-${i}`);
      }
    } finally {
      recorder.dispose();
      await editor.destroy();
    }
  },
  30_000,
);
