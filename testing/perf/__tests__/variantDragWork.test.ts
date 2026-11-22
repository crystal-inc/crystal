import { expect, it } from 'vitest';
import { addVariantFixture } from '../src/scene/addVariantFixture';
import { nodeSceneTarget } from '@repo/engine/scene';
import { getWorldTransform } from '@repo/engine/geometry';
import { createDevWorkTimingRecorder } from '@repo/shared';
import { bootEditor } from '../src/boot/bootEditor';
import { runScript } from '../src/script/runScript';

it.each([
  { descendants: 0, instances: 0 },
  { descendants: 5000, instances: 0 },
  { descendants: 0, instances: 5000 },
])(
  'dragging a variant with $descendants children and $instances consumers changes only source placement',
  async ({ descendants, instances }) => {
    const editor = await bootEditor({
      workspaceId: 'variant-drag-work',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    const graph = editor.doc.getPages()[0]!.sceneGraph;
    const recorder = createDevWorkTimingRecorder();
    try {
      addVariantFixture(graph, descendants, instances);
      editor.setViewport({ x: 0, y: 0, scale: 1 });
      editor.flushFrames(8);
      editor.select([nodeSceneTarget('variant')]);
      editor.flushFrames(2);
      recorder.drain();
      editor.resetCounters();
      const start = getWorldTransform(graph, 'variant');
      await runScript(editor, {
        id: 'drag',
        scene: 'diagnostic',
        steps: [
          {
            kind: 'pointer',
            phase: 'drag',
            from: [start.x + 450, start.y + 450],
            to: [start.x + 481, start.y + 471],
            steps: 12,
            expectSelectionCount: 1,
          },
          { kind: 'settle', phase: 'settle', maxFrames: 30 },
        ],
      });
      const spans = recorder.drain().spans;
      expect(spans.some((span) => span.stage === 'drag.sample')).toBe(true);
      expect(editor.counts.bulkCalls).toBe(0);
      expect(editor.counts.deltaRecords).toBe(16);
      expect(editor.counts.modifierIds).toBe(1);
      expect(getWorldTransform(graph, 'variant')).toMatchObject({
        x: start.x + 31,
        y: start.y + 21,
      });
      expect(graph.getNode('variant')?.parentId).toBe('set');
      // Occurrences own their placement; neither a frame nor the committed
      // release may publish thousands of untouched instances.
      if (instances)
        expect(graph.getNode('instance-0')?.components.transform).toMatchObject(
          { x: 700, y: 40 },
        );
      if (descendants)
        expect(graph.getNode('content-0')?.components.transform).toMatchObject({
          x: 0,
          y: 0,
        });
    } finally {
      recorder.dispose();
      await editor.destroy();
    }
  },
  30_000,
);
