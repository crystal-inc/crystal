import { solidFill, hexToRgba } from '@repo/paint';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSvg } from './_decodeSvg';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
// Browser Vitest cannot load HarfBuzz's sidecar wasm. Keep the product's real
// occurrence-aware TextGeometryProvider and replace only external shaping with
// deterministic wrapping based on the effective box it receives.
vi.mock('@repo/renderer/shapes/text/layout', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/renderer/shapes/text/layout')>();
  const { textFragmentToPmJson } = await import('@repo/engine/nodes');
  const plainText = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(plainText).join('');
    if (!value || typeof value !== 'object') return '';
    const record = value as Record<string, unknown>;
    return typeof record.text === 'string'
      ? record.text
      : plainText(record.content);
  };
  return {
    ...actual,
    layoutTextDoc: (
      doc: Parameters<typeof textFragmentToPmJson>[0],
      options: { boxWidth: number },
    ) => {
      const words = plainText(textFragmentToPmJson(doc)).split(' ');
      const wordsPerLine = options.boxWidth < 50 ? 1 : 2;
      const lines = [];
      let pmCursor = 1;
      for (let index = 0; index < words.length; index += wordsPerLine) {
        const text = words.slice(index, index + wordsPerLine).join(' ');
        const line: number = lines.length;
        const pmStart = pmCursor;
        const pmEnd = pmStart + text.length;
        lines.push({
          pmStart,
          pmEnd,
          blockStart: line * 30,
          baseline: line * 30 + 24,
          blockSize: 30,
          paragraphIndent: 0,
          runs: [
            {
              sourceText: text,
              text,
              pmStart,
              pmEnd,
              inlineOffset: 0,
              inlineSize: text.length * 9,
            },
          ],
        });
        pmCursor = pmEnd + 1;
      }
      return { lines };
    },
  };
});
vi.mock('@repo/renderer/shapes/text/caretPosition', () => ({
  mapPMPosToLayout: () => ({ inlineStart: 0 }),
}));

import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
} from '@repo/engine/nodes';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import {
  componentLayerId,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { runExport } from '@/features/editor/core/operations/runExport';
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';
import { saveFile } from '@/platform/saveFile';

const cleanups: Array<() => void> = [];
const TEXT = 'SAME SAME SAME SAME';

function textDoc() {
  return buildTextDocFragment([
    {
      runs: [
        {
          text: TEXT,
          marks: [
            { type: 'fontSize', attrs: { value: 18 } },
            { type: 'fills', attrs: { value: [solidFill(hexToRgba('#000000'))] } },
          ],
        },
      ],
    },
  ]);
}

function widthOverride(
  layerId: ReturnType<typeof componentLayerId>,
  value: number,
): InstancePropertyOverride {
  return {
    layerPath: [layerId],
    property: {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    },
    value: { kind: 'value', value },
  };
}

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-svg-instance-geometry-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  const layerId = componentLayerId('label');

  const set = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 100, height: 180, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 100, height: 180, rotation: 0 },
      componentVariant: { coordinates: {} },
    }),
    id: 'variant',
  };
  const source = {
    ...createNode('text', {
      transform: { x: 4, y: 4, width: 92, height: 172, rotation: 0 },
      componentLayer: { id: layerId },
    }),
    id: 'source-label',
  };
  source.components.text!.doc = textDoc();

  const instance = (id: string, x: number, width: number) => {
    const base = createInstanceNode({
      transform: { x, y: 0, width: 100, height: 180, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    return {
      ...base,
      id,
      components: {
        ...base.components,
        instanceOverrides: {
          properties: [widthOverride(layerId, width)],
        },
      },
    };
  };
  const left = instance('wide-instance', 0, 92);
  const right = instance('narrow-instance', 110, 32);
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 210, height: 180, rotation: 0 },
    }),
    id: 'slice',
    name: 'Same text, distinct geometry',
  };
  const ordinary = {
    ...createNode('text', {
      transform: { x: 300, y: 0, width: 92, height: 172, rotation: 0 },
    }),
    id: 'ordinary-text',
    name: 'Ordinary',
  };
  ordinary.components.text!.doc = textDoc();

  await doc.atomic('seed Slice occurrence geometry', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(left);
    graph.addNode(right);
    graph.addNode(slice);
    graph.addNode(ordinary);
  });

  const layoutFor = (node: typeof source) =>
    layoutTextDoc(node.components.text!.doc, {
      boxWidth: node.components.transform.width,
      boxHeight: node.components.transform.height,
      autoResize: node.components.text!.autoResize,
      verticalAlign: node.components.text!.verticalAlign,
      textTruncation: node.components.text!.textTruncation,
      maxLines: node.components.text!.maxLines,
    });
  setActiveTextLayoutSource({
    getLayoutSnapshot: (nodeId) => {
      const node = graph.getNode(nodeId);
      return node?.components.text ? layoutFor(node as typeof source) : null;
    },
    getLayoutSnapshotForOccurrence: (occurrence) =>
      occurrence.node.components.text
        ? {
            ...occurrence,
            layout: layoutFor(occurrence.node as typeof source),
          }
        : null,
  });

  cleanups.push(() => {
    setActiveTextLayoutSource(null);
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, slice, ordinary };
}

function darkInk(
  image: ImageData,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
) {
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * image.width + x) * 4;
      const luminance =
        image.data[offset]! * 0.2126 +
        image.data[offset + 1]! * 0.7152 +
        image.data[offset + 2]! * 0.0722;
      if (image.data[offset + 3]! > 32 && luminance < 160) count += 1;
    }
  }
  return count;
}

async function expectDistinctGeometry(svg: string) {
  // Four tokens per instance plus the clipped-out ordinary root: no occurrence
  // changes the source characters; only their positioned line geometry differs.
  expect(svg.match(/SAME/g)).toHaveLength(12);
  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([210, 180]);
  expect(darkInk(image, 0, 100, 80, 150)).toBe(0);
  expect(darkInk(image, 110, 210, 80, 150)).toBeGreaterThan(20);
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice SVG identical text with occurrence-specific geometry', () => {
  it('editor renders each effective text box without changing the characters', async () => {
    const { slice } = await setup();
    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    await expectDistinctGeometry(result.data!.svg!);
  });

  it('plugin renders the same per-occurrence geometry as the editor', async () => {
    const { doc, slice } = await setup();
    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: true,
    });

    expect(typeof svg).toBe('string');
    await expectDistinctGeometry(svg as string);
  });

  it('ordinary non-Slice SVG keeps the existing source text layout', async () => {
    const { ordinary } = await setup();
    const result = await runExport({
      nodeId: ordinary.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg!.match(/SAME/g)).toHaveLength(4);
    const image = await decodeSvg(result.data!.svg!);
    expect([image.width, image.height]).toEqual([92, 172]);
    expect(darkInk(image, 0, 92, 80, 150)).toBe(0);
  });
});
