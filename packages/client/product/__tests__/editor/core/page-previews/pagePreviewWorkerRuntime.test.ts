import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { createPagePreviewWorkerRuntime } from '@/features/editor/core/page-previews/worker/pagePreviewWorkerRuntime';
import * as previewRendering from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import type {
  PagePreviewFontFace,
  PagePreviewWorkerReply,
} from '@/features/editor/core/page-previews/worker/pagePreviewProtocol';

// The worker never reaches render-core here: an empty page is answered before
// anything is rendered, and a page with content fails on the canvas below.
vi.mock('@repo/render-core/dist/render_core.js', () => ({ default: vi.fn() }));

const docs: WorkspaceDoc[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const doc of docs.splice(0)) await doc.destroy();
});

async function runtimeOver(
  build: (doc: WorkspaceDoc) => Promise<void>,
  answerFonts?: (
    request: Extract<PagePreviewWorkerReply, { type: 'needFonts' }>,
  ) => readonly PagePreviewFontFace[],
) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w1' });
  docs.push(doc);
  await build(doc);
  const replies: PagePreviewWorkerReply[] = [];
  const runtime = createPagePreviewWorkerRuntime(
    (message) => {
      replies.push(message);
      if (message.type === 'needFonts' && answerFonts)
        void runtime.receive({
          type: 'font',
          requestId: message.requestId,
          faces: answerFonts(message),
        });
    },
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
    await runtime.receive({
      type: 'bake',
      pageIds: [empty, filled],
      known: {},
    });
    expect(
      replies.map((reply) => [reply.type, 'pageId' in reply && reply.pageId]),
    ).toEqual([
      ['empty', empty],
      // The page with content goes on to render (and fails on this canvas).
      ['failed', filled],
    ]);
    const [answer] = replies;
    expect(answer).toMatchObject({
      fingerprint: expect.stringMatching(/^pf1:/),
    });
  });
});

const FONT = { family: 'Roboto', weight: 400, italic: false };

async function addTextPage(doc: WorkspaceDoc, text: string): Promise<string> {
  const id = doc.addPage(text);
  await doc.atomic('Seed text', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 30 },
    });
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text,
            marks: [
              {
                type: 'fontFamily',
                attrs: { value: FONT.family, tokenRef: null },
              },
            ],
          },
        ],
      },
    ]);
    doc.getPage(id)!.sceneGraph.addNode(node);
  });
  return id;
}

it('loads another subset of a previously answered font on another page', async () => {
  const rendered: string[][] = [];
  vi.spyOn(previewRendering, 'renderPreviewPage').mockImplementation(
    async (input) => {
      const resources = await input.dependencies.collectResources(
        input.document,
        input.page,
      );
      rendered.push(resources.fonts.map((face) => face.subsetTag!));
      return { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' };
    },
  );
  let latin = '',
    cyrillic = '';
  const { runtime, replies } = await runtimeOver(
    async (doc) => {
      latin = await addTextPage(doc, 'A');
      cyrillic = await addTextPage(doc, 'Ж');
    },
    (request) => [
      {
        ...FONT,
        hash: request.tuples[0]!.text,
        subsetTag: request.tuples[0]!.text === 'A' ? 'latin' : 'cyrillic',
        bytes: new Uint8Array([1]),
      },
    ],
  );
  await runtime.receive({
    type: 'bake',
    pageIds: [latin, cyrillic],
    known: {},
  });
  expect(
    replies
      .filter((reply) => reply.type === 'needFonts')
      .map((reply) => reply.tuples[0]!.text),
  ).toEqual(['A', 'Ж']);
  expect(rendered).toEqual([['latin'], ['latin', 'cyrillic']]);
  await runtime.receive({ type: 'dispose' });
});

it('retries font residency after an empty answer', async () => {
  const rendered: number[] = [];
  vi.spyOn(previewRendering, 'renderPreviewPage').mockImplementation(
    async (input) => {
      const resources = await input.dependencies.collectResources(
        input.document,
        input.page,
      );
      rendered.push(resources.fonts.length);
      return { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' };
    },
  );
  let page = '',
    attempts = 0;
  const { runtime } = await runtimeOver(
    async (doc) => {
      page = await addTextPage(doc, 'A');
    },
    () =>
      ++attempts === 1
        ? []
        : [
            {
              ...FONT,
              hash: 'latin',
              subsetTag: 'latin',
              bytes: new Uint8Array([1]),
            },
          ],
  );
  await runtime.receive({ type: 'bake', pageIds: [page], known: {} });
  await runtime.receive({ type: 'bake', pageIds: [page], known: {} });
  expect(rendered).toEqual([0, 1]);
  await runtime.receive({ type: 'dispose' });
});
