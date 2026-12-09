import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSvg } from './_decodeSvg';
import { fakeTextOutlineSource } from './_fakeTextOutlines';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
vi.mock('@repo/renderer/shapes/text/caretPosition', () => ({
  mapPMPosToLayout: () => ({ inlineStart: 0 }),
}));

import { uniformValue } from '@repo/shared';
import { solidFill, hexToRgba, type Stroke } from '@repo/paint';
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
            {
              type: 'fills',
              attrs: { value: [solidFill(hexToRgba('#000000'))] },
            },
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

  // Two words per line in a wide box, one in a narrow one.
  setActiveTextLayoutSource(
    fakeTextOutlineSource({
      charWidth: 9,
      lineHeight: 30,
      wordsPerLine: (boxWidth) => (boxWidth < 50 ? 1 : 2),
    }),
  );
  cleanups.push(() => {
    setActiveTextLayoutSource(null);
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, slice, ordinary };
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

/** Fake outline paths of `TEXT` laid out `wordsPerLine` words to a line. */
function outlinePaths(wordsPerLine: number, stroke: string): string[] {
  const words = TEXT.split(' ');
  const paths: string[] = [];
  for (let index = 0; index < words.length; index += wordsPerLine) {
    const width = words.slice(index, index + wordsPerLine).join(' ').length * 9;
    const top = (index / wordsPerLine) * 30 + 6;
    paths.push(
      `<path d="M0 ${top}H${width}V${top + 18}H0Z" fill="#000000"${stroke}/>`,
    );
  }
  return paths;
}

async function expectEffectiveStrokes(svg: string) {
  // The same text outlined per occurrence: the source box keeps two words a
  // line under its red stroke, the narrowed override one word under blue. The
  // last, unstroked pair is the ordinary text beside the Slice, cropped away.
  expect(svg).not.toContain('<text');
  expect(svg.match(/<path [^>]*\/>/g)).toEqual([
    ...outlinePaths(2, ' stroke="#ff0000" stroke-width="2"'),
    ...outlinePaths(1, ' stroke="#0000ff" stroke-width="8"'),
    ...outlinePaths(2, ''),
  ]);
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
