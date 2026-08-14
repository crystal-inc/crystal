import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
// Browser Vitest cannot load HarfBuzz's sidecar wasm directly. Keep the public
// product TextGeometryProvider real and replace only the external shaping seam
// with deterministic geometry derived from the actual document it receives.
vi.mock('@repo/renderer/shapes/text/layout', async () => {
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
    layoutTextDoc: (doc: Parameters<typeof textFragmentToPmJson>[0]) => {
      const text = plainText(textFragmentToPmJson(doc));
      return {
        lines: [
          {
            pmStart: 1,
            blockStart: 0,
            baseline: 24,
            blockSize: 30,
            runs: [
              {
                text,
                inlineSize: text.length * 18,
                fontFamily: 'Arial',
                fontSize: 24,
                fontWeight: 400,
                fontStyle: 'normal',
                color: '#000000',
                textDecoration: 'none',
              },
            ],
          },
        ],
      };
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
import { componentLayerId } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { runExport } from '@/features/editor/core/operations/runExport';
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';
import { saveFile } from '@/platform/saveFile';

const cleanups: Array<() => void> = [];
const LEFT_TEXT = 'I';
const RIGHT_TEXT = 'WWWWWW';

function textDoc(text: string) {
  return buildTextDocFragment([
    {
      runs: [
        {
          text,
          marks: [
            { type: 'fontSize', attrs: { value: 24 } },
            { type: 'color', attrs: { value: '#000000' } },
          ],
        },
      ],
    },
  ]);
}

function textOverride(layerId: ReturnType<typeof componentLayerId>, value: string) {
  return {
    layerPath: [layerId],
    property: { kind: 'text-field' as const, field: 'content' as const },
    value: { kind: 'value' as const, value },
  };
}

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-svg-instance-text-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const detach = attachSceneGraph(graph);
  const layerId = componentLayerId('label');

  const set = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 100, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 100, height: 40, rotation: 0 },
      componentVariant: { coordinates: {} },
    }),
    id: 'variant',
  };
  const label = {
    ...createNode('text', {
      transform: { x: 4, y: 4, width: 92, height: 32, rotation: 0 },
      componentLayer: { id: layerId },
    }),
    id: 'source-label',
  };
  label.components.text!.doc = textDoc('BASEBASE');

  const leftBase = createInstanceNode({
    transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  const left = {
    ...leftBase,
    id: 'left-instance',
    components: {
      ...leftBase.components,
      instanceOverrides: { properties: [textOverride(layerId, LEFT_TEXT)] },
    },
  };
  const rightBase = createInstanceNode({
    transform: { x: 110, y: 0, width: 100, height: 40, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  const right = {
    ...rightBase,
    id: 'right-instance',
    components: {
      ...rightBase.components,
      instanceOverrides: { properties: [textOverride(layerId, RIGHT_TEXT)] },
    },
  };
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 210, height: 40, rotation: 0 },
    }),
    id: 'slice',
    name: 'Two labels',
  };

  await doc.atomic('seed Slice instance text overrides', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    graph.addNode(left);
    graph.addNode(right);
    graph.addNode(slice);
  });

  cleanups.push(() => {
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, slice };
}

async function decodeSvg(svg: string): Promise<ImageData> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function expectDistinctOverrideText(svg: string): void {
  expect(svg).toContain(`>${LEFT_TEXT}</tspan>`);
  expect(svg).toContain(`>${RIGHT_TEXT}</tspan>`);
}

async function expectDistinctRenderedOccurrences(svg: string): Promise<void> {
  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([210, 40]);
  const ink = (startX: number, endX: number) => {
    let count = 0;
    for (let y = 0; y < image.height; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        const offset = (y * image.width + x) * 4;
        const alpha = image.data[offset + 3]!;
        const luminance =
          image.data[offset]! * 0.2126 +
          image.data[offset + 1]! * 0.7152 +
          image.data[offset + 2]! * 0.0722;
        if (alpha > 32 && luminance < 160) count += 1;
      }
    }
    return count;
  };
  const leftInk = ink(0, 100);
  const rightInk = ink(110, 210);
  expect(leftInk).toBeGreaterThan(0);
  expect(rightInk).toBeGreaterThan(leftInk * 2);
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice SVG instance text occurrence export', () => {
  it('editor renders two text occurrences with their distinct instance overrides', async () => {
    const { slice } = await setup();

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expectDistinctOverrideText(result.data!.svg!);
    await expectDistinctRenderedOccurrences(result.data!.svg!);
  });

  it('plugin renders the same distinct instance text occurrences as the editor', async () => {
    const { doc, slice } = await setup();

    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: true,
    });

    expect(typeof svg).toBe('string');
    expectDistinctOverrideText(svg as string);
    await expectDistinctRenderedOccurrences(svg as string);
  });

  it('ordinary text SVG export keeps its existing positioned-text behavior', async () => {
    const { doc } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    const ordinary = {
      ...createNode('text', {
        transform: { x: 0, y: 0, width: 160, height: 40, rotation: 0 },
      }),
      id: 'ordinary-text',
      name: 'Ordinary',
    };
    ordinary.components.text!.doc = textDoc('ORDINARY');
    await doc.atomic('add ordinary text', () => graph.addNode(ordinary));

    const result = await runExport({
      nodeId: ordinary.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).toContain('>ORDINARY</tspan>');
    const image = await decodeSvg(result.data!.svg!);
    expect([...image.data].some((value, index) => index % 4 === 3 && value > 32)).toBe(true);
  });
});
