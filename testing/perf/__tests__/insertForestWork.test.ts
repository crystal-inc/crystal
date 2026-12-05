import { describe, expect, it } from 'vitest';
import { insertNodeForest } from '@repo/workspace/operations';
import { bootEditor } from '../src/boot/bootEditor';
import { buildSiteForest } from '../src/scene/buildSiteForest';
import { stallOf } from '../src/metrics/stall';

/**
 * A large forest landing on the displayed page, as an import or a paste does:
 * the document write, then every frame until the editor is quiet again. The
 * total time and the stall (longest task, time over the frame budget) are
 * logged for comparison on one machine and never asserted.
 */
async function land(sections: number) {
  const editor = await bootEditor({
    workspaceId: `insert-forest-${sections}`,
    width: 1440,
    height: 900,
    dpr: 1,
  });
  try {
    editor.flushFrames(5);
    const forest = buildSiteForest(sections);
    const page = editor.doc.getPages()[0]!;
    // Every main-thread task from the write until the editor is quiet.
    const tasks: number[] = [];
    const started = performance.now();
    await editor.doc.atomic('Insert forest', () => {
      const write = performance.now();
      insertNodeForest(page.sceneGraph, forest);
      tasks.push(performance.now() - write);
    });
    for (let i = 0; i < 400 && editor.pending() > 0; i++) {
      const start = performance.now();
      editor.flushFrames(1);
      tasks.push(performance.now() - start);
    }
    return {
      nodes: forest.length,
      inserted: page.sceneGraph.getAllNodes().size,
      totalMs: Math.round(performance.now() - started),
      tasks: tasks.length,
      ...stallOf(tasks),
      quiet: editor.pending() === 0,
    };
  } finally {
    await editor.destroy();
  }
}

describe('large forest landing', () => {
  it.each([12, 48])(
    'lands %i sections and goes quiet',
    async (sections) => {
      const result = await land(sections);
      console.info('[insert-forest]', JSON.stringify(result));
      expect(result.inserted).toBe(result.nodes);
      expect(result.quiet).toBe(true);
    },
    600_000,
  );
});
