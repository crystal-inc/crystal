import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode, createStandaloneTextFragment } from '@repo/engine/nodes';
import { openNodesInBrowser } from '@/features/editor/core/operations/openNodesInBrowser';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { createRegisteredFontSources } from '@/features/html-export/createRegisteredFontSources';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { save } from '../../../_setup/clientHost';
import type { BrowserHtmlDocument } from '@/platform/BrowserHost';
const openPreview = vi.fn((_preview: BrowserHtmlDocument) => true);
const openedHtml = () => openPreview.mock.calls[0]![0].html;
import { notify } from '@repo/ui-kit/feedback/notify';

const cleanups: Array<() => void | Promise<void>> = [];
async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  cleanups.push(detach, () => doc.destroy());
  const node = { ...createNode('frame'), name: '../<Design>/' };
  graph.addNode(node);
  return { doc, graph, node };
}
beforeEach(() => {
  vi.clearAllMocks();
  openPreview.mockImplementation(() => true);
});
afterEach(async () => {
  setCurrentDoc(null);
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe('Open in browser', () => {
  it('opens standalone HTML through the shared host without saving or mutating the document', async () => {
    const { graph, node } = await setup();
    const version = graph.getVersion();
    const result = await openNodesInBrowser({
      openPreview,
      nodeIds: [node.id],
    });
    expect(result.ok).toBe(true);
    expect(openPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining('<!doctype html>'),
        title: '../<Design>/',
      }),
    );
    const model = openedHtml().match(
      /<script type="application\/json" id="crystal-layout">([^]*?)<\/script>/,
    )?.[1];
    expect(model).toBeDefined();
    expect(JSON.parse(model!)).toMatchObject({
      roots: [node.id],
      nodes: [{ key: node.id }],
    });
    expect(save).not.toHaveBeenCalled();
    expect(graph.getVersion()).toBe(version);
  });
  it('exports document image paints and exact stored source fonts', async () => {
    const { doc, graph, node } = await setup();
    doc.addImage('image-hash', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    doc.addFont({
      id: 'source-font',
      family: 'Imported Font',
      weight: 700,
      italic: false,
      bytes: new Uint8Array([0, 1, 0, 0]),
    });
    graph.addNode(
      createNode('rect', {
        fills: {
          fills: [
            {
              visible: true,
              opacity: 1,
              paint: {
                type: 'image',
                imageHash: 'image-hash',
                scaleMode: 'fit',
              },
            },
          ],
        },
      }),
      node.id,
    );
    graph.addNode(
      createNode('text', {
        text: {
          ...createNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'Editable',
                    marks: [
                      { type: 'fontFamily', attrs: { value: 'Imported Font' } },
                      { type: 'fontWeight', attrs: { value: 700 } },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      node.id,
    );
    const result = await openNodesInBrowser({
      openPreview,
      nodeIds: [node.id],
    });
    expect(result.ok).toBe(true);
    const html = openedHtml();
    expect(html).toContain('data:image/png;base64,iVBORw==');
    expect(html).toContain('data:font/ttf;base64,AAEAAA==');
    expect(html).toContain('font-weight:700');
    expect(notify).not.toHaveBeenCalled();
  });
  it('reports a blocked browser without saving a file', async () => {
    const { node } = await setup();
    openPreview.mockReturnValue(false);
    expect(
      await openNodesInBrowser({ openPreview, nodeIds: [node.id] }),
    ).toMatchObject({
      ok: false,
      error: { code: 'preview-failed' },
    });
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('built-in browser'),
      { severity: 'error' },
    );
    expect(save).not.toHaveBeenCalled();
  });
  it('reports missing assets instead of fetching them', async () => {
    const { graph, node } = await setup();
    graph.addNode(
      createNode('image', {
        image: { src: 'https://example.com/a.png', fit: 'cover' },
      }),
      node.id,
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await openNodesInBrowser({
      openPreview,
      nodeIds: [node.id],
    });
    expect(result.ok).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('warning'));
    fetchSpy.mockRestore();
  });
  it('does not save a partial file on a missing selection or output limit', async () => {
    const { node } = await setup();
    expect(
      await openNodesInBrowser({ openPreview, nodeIds: ['missing'] }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await openNodesInBrowser({
        openPreview,
        nodeIds: [node.id],
        maxBytes: 50,
      }),
    ).toMatchObject({ ok: false });
    expect(openPreview).not.toHaveBeenCalled();
  });
  it('rejects oversized local assets before encoding them', async () => {
    const { doc } = await setup();
    doc.addImage('huge', new Uint8Array(100));
    const resources = createHtmlExportResources(doc, { maxResourceBytes: 50 });
    expect(() => resources.image?.('huge')).toThrow('resource');
  });
});

it('returns the resource-limit code when local font bytes exceed the export budget', async () => {
  const { doc, graph, node } = await setup();
  doc.addFont({
    id: 'big',
    family: 'Big Font',
    weight: 400,
    italic: false,
    bytes: new Uint8Array(5000),
  });
  graph.addNode(
    createNode('text', {
      text: {
        ...createNode('text').components.text!,
        doc: createStandaloneTextFragment({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Large font',
                  marks: [{ type: 'fontFamily', attrs: { value: 'Big Font' } }],
                },
              ],
            },
          ],
        }),
      },
    }),
    node.id,
  );
  expect(
    await openNodesInBrowser({
      openPreview,
      nodeIds: [node.id],
      maxBytes: 3000,
    }),
  ).toMatchObject({ ok: false, error: { code: 'preview-resource-limit' } });
  expect(openPreview).not.toHaveBeenCalled();
});

it('keeps canvas font subset preference in CSS declaration order', () => {
  const sources = createRegisteredFontSources(
    [
      {
        buffer: new Uint8Array([1]).buffer,
        unicodeRanges: [[0, 255]],
        subsetTag: 'latin',
      },
      {
        buffer: new Uint8Array([2]).buffer,
        unicodeRanges: [[0, 255]],
        subsetTag: 'latin-alt',
      },
      { buffer: new Uint8Array([3]).buffer },
    ],
    (bytes) => `data:font/ttf;base64,${btoa(String.fromCharCode(...bytes))}`,
  );
  expect(sources.map((source) => source.dataUrl)).toEqual([
    'data:font/ttf;base64,Aw==',
    'data:font/ttf;base64,Ag==',
    'data:font/ttf;base64,AQ==',
  ]);
  expect(sources[2]?.unicodeRange).toBe('U+0-ff');
});

it('retains source variable font bytes when an edit introduces a new weight', async () => {
  const { doc } = await setup();
  doc.addFont({
    id: 'source',
    family: 'Imported Variable',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([0, 1, 0, 0]),
  });
  const resources = createHtmlExportResources(doc);
  expect(
    resources.font?.({
      family: 'Imported Variable',
      weight: 800,
      italic: false,
    }),
  ).toEqual([{ dataUrl: 'data:font/ttf;base64,AAEAAA==' }]);
});

it('uses the supplied side canvas document and graph rather than the main workspace', async () => {
  const { node } = await setup();
  const side = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
  });
  const page = side.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createNode('frame'),
    id: node.id,
    name: 'Side selection',
  });
  const view = createPageCanvasSession(
    side,
    page,
    {
      viewId: 'side',
      paneId: 'side-pane',
      resource: { kind: 'canvas', key: 'side' },
    },
    () => true,
  );
  cleanups.push(
    () => side.destroy(),
    () => view.close(),
  );
  const result = await openNodesInBrowser(
    { openPreview, nodeIds: [node.id] },
    view.session,
  );
  expect(result.ok).toBe(true);
  expect(openPreview).toHaveBeenCalledWith(
    expect.objectContaining({
      html: expect.stringContaining('<title>Side selection</title>'),
      title: 'Side selection',
    }),
  );
});
