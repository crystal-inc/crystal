import { solidFill, hexToRgba } from '@repo/paint';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSvg } from './_decodeSvg';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
vi.mock('@/features/editor/core/operations/textGeometryProvider', () => ({
  createTextGeometryProvider: () => ({
    getPositionedText: (nodeId: string) =>
      nodeId === 'fixed-height-text'
        ? [
            {
              x: 0,
              blockStart: 0,
              baseline: 15,
              height: 20,
              runs: [
                {
                  xOffset: 0,
                  text: 'FIRST',
                  fontFamily: 'Arial',
                  fontSize: 16,
                  fontWeight: 400,
                  fontStyle: 'normal',
                  fills: [solidFill(hexToRgba('#000000'))],
                },
              ],
            },
            {
              x: 0,
              blockStart: 20,
              baseline: 35,
              height: 20,
              runs: [
                {
                  xOffset: 0,
                  text: 'SECOND',
                  fontFamily: 'Arial',
                  fontSize: 16,
                  fontWeight: 400,
                  fontStyle: 'normal',
                  fills: [solidFill(hexToRgba('#000000'))],
                },
              ],
            },
          ]
        : null,
  }),
}));

import { WorkspaceTesting } from '@repo/workspace/testing';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  createRenderCoreExportChannel,
  type RenderCoreExportExports,
} from '@repo/renderer/render-core/readback/ExportChannel';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { publishEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { runExport } from '@/features/editor/core/operations/runExport';
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';
import { saveFile } from '@/platform/saveFile';

/**
 * Product's public export boundary is the published RasterExportChannel. The
 * production canvas host supplies a compiled render-core module there; this
 * browser suite cannot build/load that Rust artifact, so it drives the real
 * ExportChannel + WasmExportTransport adapters with known encoded fixtures.
 * RenderState's public decoded tests own actual PNG/JPG scene composition, exact
 * crop and encoding; its PDF parity suite rasterizes real emitted PDF bytes.
 * These browser cases prove the editor/plugin adapters preserve those assets.
 */
function bytesFromBase64(encoded: string): Uint8Array<ArrayBuffer> {
  const raw = atob(encoded);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes;
}

const PNG_RED_BLUE = bytesFromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9+CLHQAAAAAElFTkSuQmCC',
);
const JPG_RED_BLUE = bytesFromBase64(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAABAAIDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACv/EABoQAAEFAQAAAAAAAAAAAAAAAAYABAc2drX/xAAVAQEBAAAAAAAAAAAAAAAAAAAFCv/EABoRAAEFAQAAAAAAAAAAAAAAAAgABjh4twf/2gAMAwEAAhEDEQA/ACLSDfjfXkvaeq04E4QhvVUecjaCLM2YJXWU7pqDpX//2Q==',
);

const cleanups: Array<() => void> = [];

function wasmModule(bytes: Uint8Array): RenderCoreExportExports {
  const heap = new Uint8Array(bytes.length + 16);
  heap.set(bytes, 8);
  let takenLength = 0;
  return {
    _export_node: () => 41,
    _export_region: () => 42,
    _export_step: () => 1,
    _export_status: () => 3,
    _export_cancel: () => {},
    _export_take: () => {
      takenLength = bytes.length;
      return 8;
    },
    _export_take_geometry: () => 0,
      _export_take_len: () => takenLength,
    _export_node_pdf: () => 8,
    _export_node_pdf_begin: () => 8,
    _export_node_pdf_job_status: () => 3,
    _export_node_pdf_take: () => {
      takenLength = bytes.length;
      return 8;
    },
    _export_node_pdf_cancel: () => {},
    _export_node_pdf_status: () => 3,
    _export_node_pdf_len: () => bytes.length,
    _export_node_pdf_report: () => 0,
    _export_node_pdf_report_len: () => 0,
    HEAPU8: heap,
  };
}

async function decode(bytes: Uint8Array, type: string): Promise<ImageData> {
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(bytes)], { type }),
  );
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function expectRedThenBlue(image: ImageData, lossy: boolean): void {
  expect([image.width, image.height]).toEqual([2, 1]);
  if (!lossy) {
    expect([...image.data.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...image.data.slice(4, 8)]).toEqual([0, 0, 255, 255]);
    return;
  }
  expect(image.data[0]).toBeGreaterThan(image.data[2]! + 100);
  expect(image.data[6]).toBeGreaterThan(image.data[4]! + 100);
}

async function setup(
  bytes: Uint8Array,
  sliceTransform = { x: 10, y: 20, width: 2, height: 1, rotation: 90 },
) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-public-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detach = attachSceneGraph(page.sceneGraph);
  const slice = {
    ...createNode('slice', {
      transform: sliceTransform,
    }),
    id: 'slice',
    name: 'Crop',
  };
  await doc.atomic('seed', () => page.sceneGraph.addNode(slice));

  const channel = createRenderCoreExportChannel(
    wasmModule(bytes),
    (id) =>
      id === slice.id ? { id: 7, generation: page.sceneGraph } : undefined,
    { schedule: (step) => step(), dispose() {} },
  );
  cleanups.push(
    publishEditorExportChannel(channel),
    () => channel.dispose(),
    () => {
      detach();
      setCurrentDoc(null);
      void doc.destroy();
    },
  );
  return { doc, graph: page.sceneGraph, slice };
}

async function addSvgPixels(
  doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>,
  graph: SceneGraphLike,
): Promise<void> {
  await doc.atomic('add SVG pixels', () => {
    graph.addNode({
      ...createNode('rect', {
        transform: { x: -1, y: 0, width: 2, height: 1, rotation: 0 },
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      id: 'red',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 1, y: 0, width: 2, height: 1, rotation: 0 },
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      id: 'blue',
    });
  });
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice public raster exports', () => {
  it('editor PNG preserves a decodable Slice asset through the public channel', async () => {
    const { slice } = await setup(PNG_RED_BLUE);

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'png', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    const image = await decode(result.data!.bytes!, 'image/png');
    expectRedThenBlue(image, false);
  });

  it('editor JPG preserves a decodable Slice asset through the public channel', async () => {
    const { slice } = await setup(JPG_RED_BLUE);

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'jpg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    const image = await decode(result.data!.bytes!, 'image/jpeg');
    expectRedThenBlue(image, true);
  });

  it('plugin PNG preserves a decodable Slice asset through the public channel', async () => {
    const { doc, slice } = await setup(PNG_RED_BLUE);

    const bytes = await createExportPort(doc).exportNode(slice.id, {
      format: 'png',
      scale: 1,
      contentsOnly: true,
    });

    expect(bytes).toBeInstanceOf(Uint8Array);
    const image = await decode(bytes as Uint8Array, 'image/png');
    expectRedThenBlue(image, false);
  });

  it('plugin JPG preserves a decodable Slice asset through the public channel', async () => {
    const { doc, slice } = await setup(JPG_RED_BLUE);

    const bytes = await createExportPort(doc).exportNode(slice.id, {
      format: 'jpg',
      scale: 1,
      quality: 1,
      contentsOnly: true,
    });

    expect(bytes).toBeInstanceOf(Uint8Array);
    const image = await decode(bytes as Uint8Array, 'image/jpeg');
    expectRedThenBlue(image, true);
  });

  it('editor PDF preserves bytes through the public export channel', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7\n%%EOF');
    const { slice } = await setup(pdf);

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'pdf', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(new TextDecoder().decode(result.data!.bytes!)).toBe(
      '%PDF-1.7\n%%EOF',
    );
  });

  it('plugin PDF returns the same PDF bytes as editor export', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7\n%%EOF');
    const { doc, slice } = await setup(pdf);

    const bytes = await createExportPort(doc).exportNode(slice.id, {
      format: 'pdf',
      contentsOnly: true,
    });

    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe(
      '%PDF-1.7\n%%EOF',
    );
  });

  it('editor SVG serializes and renders the composed Slice region', async () => {
    const { doc, graph, slice } = await setup(PNG_RED_BLUE, {
      x: 0,
      y: 0,
      width: 2,
      height: 1,
      rotation: 0,
    });
    await addSvgPixels(doc, graph);

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).not.toContain('data-node-id="slice"');
    const image = await decodeSvg(result.data!.svg!);
    expectRedThenBlue(image, false);
  });

  it('plugin SVG renders the same composed Slice region as editor export', async () => {
    const { doc, graph, slice } = await setup(PNG_RED_BLUE, {
      x: 0,
      y: 0,
      width: 2,
      height: 1,
      rotation: 0,
    });
    await addSvgPixels(doc, graph);

    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: false,
    });

    expect(typeof svg).toBe('string');
    const image = await decodeSvg(svg as string);
    expectRedThenBlue(image, false);
  });

  it('editor SVG keeps a clipping frame shadow outside its descendant clip', async () => {
    const { doc, graph, slice } = await setup(PNG_RED_BLUE, {
      x: 0,
      y: 0,
      width: 60,
      height: 40,
      rotation: 0,
    });
    await doc.atomic('add clipping frame with shadow', () => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
          fills: {
            fills: [
              {
                paint: {
                  type: 'solid',
                  color: { r: 1, g: 0, b: 0, a: 1 },
                },
                opacity: 1,
                visible: true,
              },
            ],
          },
          children: { clipContent: true },
          effects: {
            effects: [
              {
                type: 'dropShadow',
                visible: true,
                color: { r: 0, g: 0, b: 0, a: 1 },
                offset: { x: 10, y: 0 },
                radius: 2,
                spread: 0,
              },
            ],
          },
        }),
        id: 'clipping-frame',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 15, y: 5, width: 20, height: 10, rotation: 0 },
            fills: {
              fills: [
                {
                  paint: {
                    type: 'solid',
                    color: { r: 0, g: 0, b: 1, a: 1 },
                  },
                  opacity: 1,
                  visible: true,
                },
              ],
            },
          }),
          id: 'clipped-child',
        },
        'clipping-frame',
      );
    });

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    const image = await decodeSvg(result.data!.svg!);
    const outsideFrame = (20 * image.width + 35) * 4;
    expect(image.data[outsideFrame + 3]).toBeGreaterThan(0);
    expect(image.data[outsideFrame + 2]).toBeLessThan(20);
  });

  it('editor SVG renders fixed-height text below its authored effect box', async () => {
    const { doc, graph, slice } = await setup(PNG_RED_BLUE, {
      x: 0,
      y: 0,
      width: 80,
      height: 50,
      rotation: 0,
    });
    const text = {
      ...createNode('text', {
        transform: { x: 4, y: 0, width: 72, height: 5, rotation: 0 },
        effects: {
          effects: [{ type: 'blur', visible: true, radius: 2 }],
        },
      }),
      id: 'fixed-height-text',
    };
    if (!text.components.text) throw new Error('text component missing');
    text.components.text.autoResize = 'fixed';
    text.components.text.textTruncation = 'none';
    text.components.text.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'FIRST',
            marks: [
              { type: 'fontSize', attrs: { value: 16 } },
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#000000'))] } },
            ],
          },
        ],
      },
      {
        runs: [
          {
            text: 'SECOND',
            marks: [
              { type: 'fontSize', attrs: { value: 16 } },
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#000000'))] } },
            ],
          },
        ],
      },
    ]);
    await doc.atomic('add fixed-height text', () => graph.addNode(text));

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    const image = await decodeSvg(result.data!.svg!);
    let lowerRowsAlpha = 0;
    for (let y = 20; y < image.height; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        lowerRowsAlpha += image.data[(y * image.width + x) * 4 + 3]!;
      }
    }
    expect(lowerRowsAlpha).toBeGreaterThan(1_000);
  });

  it('editor SVG renders descendants through a rounded frame silhouette', async () => {
    const { doc, graph, slice } = await setup(PNG_RED_BLUE, {
      x: 0,
      y: 0,
      width: 40,
      height: 40,
      rotation: 0,
    });
    await doc.atomic('add rounded clipping frame', () => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
          cornerRadius: { cornerRadius: uniformValue(8) },
          children: { clipContent: true },
        }),
        id: 'rounded-frame',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
            fills: {
              fills: [
                {
                  paint: {
                    type: 'solid',
                    color: { r: 0, g: 0, b: 1, a: 1 },
                  },
                  opacity: 1,
                  visible: true,
                },
              ],
            },
          }),
          id: 'rounded-child',
        },
        'rounded-frame',
      );
    });

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    const image = await decodeSvg(result.data!.svg!);
    const corner = (10 * image.width + 10) * 4;
    const center = (20 * image.width + 20) * 4;
    expect(image.data[corner + 3]).toBeLessThan(32);
    expect(image.data[center + 2]).toBeGreaterThan(220);
    expect(image.data[center + 3]).toBeGreaterThan(220);
  });
});


it('exports translucent image tiles at intrinsic size without duplicate text', async () => {
  const { createStandaloneSceneGraph } = await import('@repo/engine/testing');
  const { serializeNodesToHtml } = await import('@repo/engine/html-export');
  const { encodeImageDataUrl } = await import('@repo/shared');
  const { loadHtmlImageSize } = await import('@/features/html-export/loadHtmlImageSize');
  const canvas = new OffscreenCanvas(32, 24);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ff0000';
  context.fillRect(0, 0, 32, 24);
  const png = await canvas.convertToBlob({ type: 'image/png' });
  const source = encodeImageDataUrl(new Uint8Array(await png.arrayBuffer()));
  const size = await loadHtmlImageSize(null, source);
  expect(size).toEqual({ width: 32, height: 24 });
  const graph = createStandaloneSceneGraph();
  const text = createNode('text', { fills: { fills: [{ paint: { type: 'image', imageHash: source, scaleMode: 'tile' }, opacity: 0.5, visible: true }] } });
  text.components.text!.doc = buildTextDocFragment([{ runs: [{ text: 'Paint', marks: [] }] }]);
  graph.addNode(text);
  const result = serializeNodesToHtml(graph, [text.id], { resources: { imageSize: () => size } });
  if (!result.ok) throw new Error(result.error.kind);
  const parsed = new DOMParser().parseFromString(result.html, 'text/html');
  const span = parsed.querySelector<HTMLElement>('.crystal-text span')!;
  expect(span.textContent).toBe('Paint');
  expect(parsed.querySelectorAll('.crystal-text span')).toHaveLength(1);
  expect(span.style.backgroundRepeat).toBe('repeat');
  const sourceUrl = span.style.backgroundImage.slice(5, -2);
  const svg = decodeURIComponent(sourceUrl.slice(sourceUrl.indexOf(',') + 1));
  const image = await decodeSvg(svg);
  expect(image.width).toBe(32);
  expect(image.height).toBe(24);
  expect([...image.data.slice(0, 4)]).toEqual([255, 0, 0, 128]);
});
