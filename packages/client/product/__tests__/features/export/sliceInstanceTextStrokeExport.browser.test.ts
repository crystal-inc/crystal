import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
// Browser Vitest cannot load HarfBuzz's sidecar wasm. Keep the product's real
// occurrence-aware provider and replace only external shaping with deterministic
// wrapping driven by the effective occurrence box.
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
    layoutTextDoc: (
      doc: Parameters<typeof textFragmentToPmJson>[0],
      options: { boxWidth: number },
    ) => {
      const words = plainText(textFragmentToPmJson(doc)).split(' ');
      const wordsPerLine = options.boxWidth < 50 ? 1 : 2;
      const lines: Array<{
        pmStart: number;
        blockStart: number;
        baseline: number;
        blockSize: number;
        runs: Array<{
          text: string;
          inlineSize: number;
          fontFamily: string;
          fontSize: number;
          fontWeight: number;
          fontStyle: 'normal';
          color: string;
          textDecoration: 'none';
        }>;
      }> = [];
      for (let index = 0; index < words.length; index += wordsPerLine) {
        const text = words.slice(index, index + wordsPerLine).join(' ');
        const lineIndex = lines.length;
        lines.push({
          pmStart: 1,
          blockStart: lineIndex * 30,
          baseline: 24,
          blockSize: 30,
          runs: [
            {
              text,
              inlineSize: text.length * 9,
              fontFamily: 'Arial',
              fontSize: 18,
              fontWeight: 400,
              fontStyle: 'normal',
              color: '#000000',
              textDecoration: 'none',
            },
          ],
        });
      }
      return { lines };
    },
  };
});
vi.mock('@repo/renderer/shapes/text/caretPosition', () => ({
  mapPMPosToLayout: () => ({ inlineStart: 0 }),
}));

import { uniformValue } from '@repo/shared';
import type { Stroke } from '@repo/paint';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
} from '@repo/engine/nodes';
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

function solidStroke(
  color: { r: number; g: number; b: number; a: number },
  weight: number,
): Stroke {
  return {
    paint: { type: 'solid', color },
    weight: uniformValue(weight),
    opacity: 1,
    position: 'center',
    visible: true,
  };
}

const RED_STROKE = solidStroke({ r: 1, g: 0, b: 0, a: 1 }, 2);
const BLUE_STROKE = solidStroke({ r: 0, g: 0, b: 1, a: 1 }, 8);

function textDoc() {
  return buildTextDocFragment([
    {
      runs: [
        {
          text: TEXT,
          marks: [
            { type: 'fontSize', attrs: { value: 18 } },
            { type: 'color', attrs: { value: '#000000' } },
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

function strokesOverride(
  layerId: ReturnType<typeof componentLayerId>,
  strokes: Stroke[],
): InstancePropertyOverride {
  return {
    layerPath: [layerId],
    property: {
      kind: 'component-field',
      component: 'strokes',
      path: ['strokes'],
    },
    value: { kind: 'value', value: strokes },
  };
}

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-svg-instance-stroke-${Math.random().toString(36).slice(2)}`,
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
      strokes: { strokes: [RED_STROKE] },
    }),
    id: 'source-label',
  };
  source.components.text!.doc = textDoc();

  const instance = (
    id: string,
    x: number,
    properties: readonly InstancePropertyOverride[],
  ) => {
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
        instanceOverrides: { properties },
      },
    };
  };
  const left = instance('source-stroke-instance', 0, []);
  const right = instance('overridden-stroke-instance', 110, [
    widthOverride(layerId, 32),
    strokesOverride(layerId, [BLUE_STROKE]),
  ]);
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 210, height: 180, rotation: 0 },
    }),
    id: 'slice',
    name: 'Same text, distinct stroke',
  };
  const ordinary = {
    ...createNode('text', {
      transform: { x: 300, y: 0, width: 92, height: 172, rotation: 0 },
    }),
    id: 'ordinary-unstroked-text',
    name: 'Ordinary unstroked text',
  };
  ordinary.components.text!.doc = textDoc();

  await doc.atomic('seed Slice occurrence strokes', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(left);
    graph.addNode(right);
    graph.addNode(slice);
    graph.addNode(ordinary);
  });

  cleanups.push(() => {
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, slice, ordinary };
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

function coloredInk(
  image: ImageData,
  x0: number,
  x1: number,
  channel: 'red' | 'blue',
): number {
  let count = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * image.width + x) * 4;
      const red = image.data[offset]!;
      const green = image.data[offset + 1]!;
      const blue = image.data[offset + 2]!;
      const alpha = image.data[offset + 3]!;
      const selected = channel === 'red' ? red : blue;
      const opposite = channel === 'red' ? blue : red;
      if (alpha > 32 && selected > green + 40 && selected > opposite + 40) {
        count += 1;
      }
    }
  }
  return count;
}

async function expectEffectiveStrokes(svg: string) {
  expect(svg).toContain('stroke="#ff0000"');
  expect(svg).toContain('stroke-width="2"');
  expect(svg).toContain('stroke="#0000ff"');
  expect(svg).toContain('stroke-width="8"');
  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([210, 180]);
  expect(coloredInk(image, 0, 100, 'red')).toBeGreaterThan(20);
  expect(coloredInk(image, 0, 100, 'blue')).toBe(0);
  expect(coloredInk(image, 110, 210, 'blue')).toBeGreaterThan(80);
  expect(coloredInk(image, 110, 210, 'red')).toBe(0);
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice SVG occurrence-specific text strokes', () => {
  it('editor renders source and effective occurrence strokes without changing text', async () => {
    const { slice } = await setup();
    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    await expectEffectiveStrokes(result.data!.svg!);
  });

  it('plugin renders the same effective occurrence strokes', async () => {
    const { doc, slice } = await setup();
    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: true,
    });

    expect(typeof svg).toBe('string');
    await expectEffectiveStrokes(svg as string);
  });

  it('ordinary unstroked SVG remains stroke-free', async () => {
    const { ordinary } = await setup();
    const result = await runExport({
      nodeId: ordinary.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).not.toContain('stroke=');
  });
});
