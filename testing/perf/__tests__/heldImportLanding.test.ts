/**
 * An import that holds its place with real frames lands behind them, unseen,
 * and replaces them at once.
 *
 * The real editor runs a placeholder import of a ~1.5k-node site with a second
 * root beside it: the frames are on the canvas (never staged) from the start,
 * the content stays off the canvas while it is written and prepared, the user
 * moves the page frame meanwhile, and after the release the content shows
 * where the frame is, with the frames gone. Counts and states, not time.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import { beginPlaceholderImport } from '@repo/workspace/operations';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';
import { buildSiteForest } from '../src/scene/buildSiteForest';

let booted: BootedEditor | null = null;
afterEach(async () => {
  await booted?.destroy();
  booted = null;
});

function siteIR(): SourceImportIR {
  // Image nodes would need assets; the site's structure is what matters here.
  const nodes: BaseNode[] = buildSiteForest(12).filter(
    (node) => node.type !== 'image',
  );
  const set = createNode('frame', {
    transform: { x: 1600, y: 0, width: 400, height: 300 },
  });
  set.name = 'Definitions';
  nodes.push(set);
  return {
    pages: [
      {
        meta: { name: 'Site' },
        nodes,
        rootIds: [nodes[0]!.id],
        imageNodeAssets: new Map(),
      },
    ],
    assets: new Map(),
    warnings: [],
  };
}

describe('held import landing', () => {
  it('shows only its frames until released, then the content where the frame was moved', async () => {
    booted = await bootEditor({
      workspaceId: 'held-import-landing',
      width: 1440,
      height: 900,
      dpr: 1,
    });
    const editor = booted;
    editor.flushFrames(5);
    const page = editor.doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const job = await beginPlaceholderImport(editor.doc, {
      label: 'Import web page',
      pageId: page.id,
      frame: { x: 0, y: 0, width: 1440, height: 900, name: 'example.com' },
    });
    const [frame] = job.placeholderIds();
    let turns = 0;
    const slices = {
      budgetMs: 2,
      yield: async () => {
        editor.flushFrames(1);
        if (++turns === 6)
          await editor.doc.atomic('Move', () =>
            graph.updateComponent(frame!, 'transform', { x: 500, y: 200 }),
          );
      },
    };
    const onCanvas = (id: string) =>
      graph.getNode(id) !== undefined &&
      graph.getNode(id)!.components.appearance.visible &&
      !editor.landings.isStaged(id);

    await job.place(siteIR(), slices);
    expect(job.placeholderIds()).toHaveLength(2);
    const landing = editor.landings.beginLanding({
      pageId: page.id,
      label: 'Import web page',
      holdReveal: true,
    });
    expect(landing.inert).toBe(false);
    landing.claim(job.contentRootIds());
    await job.write(slices);
    job.align();
    landing.end();
    let ready: boolean | null = null;
    landing.ready.then((value) => (ready = value));
    for (let i = 0; i < 2000 && ready === null; i += 1) {
      editor.flushFrames(1);
      await Promise.resolve();
    }
    expect(ready).toBe(true);
    // Prepared and held: the frames show, the content does not.
    expect(job.placeholderIds().every(onCanvas)).toBe(true);
    expect(job.contentRootIds().some(onCanvas)).toBe(false);

    const shown = job.reveal()!;
    landing.release();
    for (let i = 0; i < 400 && editor.pending() > 0; i += 1)
      editor.flushFrames(1);
    expect(await landing.settled).toBe('revealed');
    expect(shown.size).toBe(2);
    expect(job.placeholderIds().some((id) => graph.getNode(id))).toBe(false);
    expect(job.contentRootIds().every(onCanvas)).toBe(true);
    const root = graph.getNode(shown.get(frame!)!)!;
    expect(root.components.transform).toMatchObject({ x: 500, y: 200 });
  }, 300_000);
});
