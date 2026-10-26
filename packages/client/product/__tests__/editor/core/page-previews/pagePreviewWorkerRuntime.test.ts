import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { createPagePreviewWorkerRuntime } from '@/features/editor/core/page-previews/worker/pagePreviewWorkerRuntime';
import type { PagePreviewWorkerReply } from '@/features/editor/core/page-previews/worker/pagePreviewProtocol';

// The worker never reaches render-core here: an empty page is answered before
// anything is rendered, and a page with content fails on the canvas below.
vi.mock('@repo/render-core/dist/render_core.js', () => ({ default: vi.fn() }));

const docs: WorkspaceDoc[] = [];

afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

async function runtimeOver(build: (doc: WorkspaceDoc) => Promise<void>) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w1' });
  docs.push(doc);
  await build(doc);
  const replies: PagePreviewWorkerReply[] = [];
  const runtime = createPagePreviewWorkerRuntime(
    (message) => replies.push(message),
    {
      canRender: () => true,
      createCanvas: () => {
        throw new Error('no canvas in this test');
      },
    },
  );
  await runtime.receive({
    type: 'init',
    wasm: new ArrayBuffer(4),
    bundledFonts: [],
    snapshot: doc.captureSnapshot(),
  });
  return { doc, replies, runtime };
}

describe('page preview worker runtime', () => {
  it('answers an empty page as empty and renders nothing for it', async () => {
    let filled = '';
    let empty = '';
    const { replies, runtime } = await runtimeOver(async (doc) => {
      filled = doc.getPages()[0]!.id;
      empty = doc.addPage('Empty');
      await doc.atomic('Seed', () => {
        doc.getPage(filled)!.sceneGraph.addNode(
          createNode('rect', {
            transform: { x: 0, y: 0, width: 40, height: 40 },
          }),
        );
      });
    });
    replies.length = 0;
    await runtime.receive({ type: 'bake', pageIds: [empty, filled], known: {} });
    expect(replies.map((reply) => [reply.type, 'pageId' in reply && reply.pageId])).toEqual([
      ['empty', empty],
      // The page with content goes on to render (and fails on this canvas).
      ['failed', filled],
    ]);
    const [answer] = replies;
    expect(answer).toMatchObject({ fingerprint: expect.stringMatching(/^pf1:/) });
  });
});
