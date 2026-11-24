import { describe, expect, it } from 'vitest';
import { insertNodeForest } from '@repo/workspace/operations';
import { bootEditor } from '../src/boot/bootEditor';
import { buildSiteForest } from '../src/scene/buildSiteForest';

/**
 * A large forest landing on the displayed page, as an import or a paste does:
 * the document write, then every frame until the editor is quiet again. Wall
 * times are logged for comparison on one machine and never asserted.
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
    const write = performance.now();
    await editor.doc.atomic('Insert forest', () =>
      insertNodeForest(page.sceneGraph, forest),
    );
    const writeMs = performance.now() - write;
    const frames: number[] = [];
    for (let i = 0; i < 400 && editor.pending() > 0; i++) {
      const start = performance.now();
      editor.flushFrames(1);
      frames.push(performance.now() - start);
    }
    return {
      nodes: forest.length,
      inserted: page.sceneGraph.getAllNodes().size,
      writeMs: Math.round(writeMs),
      frames: frames.length,
      worstFrameMs: Math.round(Math.max(0, ...frames)),
      framesMs: Math.round(frames.reduce((sum, ms) => sum + ms, 0)),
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
