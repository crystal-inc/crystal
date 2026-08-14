import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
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
            baseline: 28,
            blockSize: 34,
            runs: [
              {
                text,
                inlineSize: text.length * 20,
                fontFamily: 'Arial',
                fontSize: 28,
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
const TEXT_DEF = 'nested-label-text';
const LEFT_TEXT = 'I';
const RIGHT_TEXT = 'WWWWWW';

function textDoc(text: string) {
  return buildTextDocFragment([
    {
      runs: [
        {
          text,
          marks: [
            { type: 'fontSize', attrs: { value: 28 } },
            { type: 'color', attrs: { value: '#000000' } },
          ],
        },
      ],
    },
  ]);
}

function nestedTextOverride(
  layerId: ReturnType<typeof componentLayerId>,
  value: string,
): InstancePropertyOverride {
  return {
    layerPath: [layerId],
    property: {
      kind: 'component-field',
      component: 'componentProperties',
      path: ['values', TEXT_DEF],
    },
    value: { kind: 'value', value },
  };
}

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-nested-instance-text-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);

  const outerSet = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 210, height: 60, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'outer-variant', variantAxes: [] },
    }),
    id: 'outer-set',
  };
  const outerVariant = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 210, height: 60, rotation: 0 },
      componentVariant: { coordinates: {} },
    }),
    id: 'outer-variant',
  };
  const innerSetBase = createNode('frame', {
    transform: { x: 800, y: 500, width: 100, height: 60, rotation: 0 },
    appearance: { visible: false },
    componentSet: { defaultVariantId: 'inner-variant', variantAxes: [] },
  });
  const innerSet = {
    ...innerSetBase,
    id: 'inner-set',
    components: {
      ...innerSetBase.components,
      componentPropertyDefs: {
        definitions: [
          {
            id: TEXT_DEF,
            name: 'Label',
            type: 'text' as const,
            defaultValue: 'BASE',
          },
        ],
      },
    },
  };
  const innerVariant = {
    ...createNode('frame', {
      transform: { x: 800, y: 500, width: 100, height: 60, rotation: 0 },
      componentVariant: { coordinates: {} },
    }),
    id: 'inner-variant',
  };
  const sourceText = {
    ...createNode('text', {
      transform: { x: 4, y: 4, width: 92, height: 52, rotation: 0 },
      componentLayer: { id: componentLayerId('shared-label') },
      componentPropertyRefs: { characters: TEXT_DEF },
    }),
    id: 'shared-source-text',
  };
  sourceText.components.text!.doc = textDoc('BASE');

  const nested = (
    id: string,
    layerId: ReturnType<typeof componentLayerId>,
    x: number,
  ) => {
    const base = createInstanceNode({
      transform: { x, y: 0, width: 100, height: 60, rotation: 0 },
      componentSetId: innerSet.id,
      variantId: innerVariant.id,
    });
    return {
      ...base,
      id,
      components: {
        ...base.components,
        componentLayer: { id: layerId },
        componentProperties: { values: { [TEXT_DEF]: 'BASE' } },
      },
    };
  };
  const leftLayer = componentLayerId('left-nested');
  const rightLayer = componentLayerId('right-nested');
  const leftNested = nested('left-nested-source', leftLayer, 0);
  const rightNested = nested('right-nested-source', rightLayer, 110);

  const rootBase = createInstanceNode({
    transform: { x: 0, y: 0, width: 210, height: 60, rotation: 0 },
    componentSetId: outerSet.id,
    variantId: outerVariant.id,
  });
  const root = {
    ...rootBase,
    id: 'outer-instance',
    components: {
      ...rootBase.components,
      instanceOverrides: {
        properties: [
          nestedTextOverride(leftLayer, LEFT_TEXT),
          nestedTextOverride(rightLayer, RIGHT_TEXT),
        ],
      },
    },
  };
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 210, height: 60, rotation: 0 },
    }),
    id: 'slice',
  };
  const ordinary = {
    ...createNode('text', {
      transform: { x: 300, y: 0, width: 92, height: 52, rotation: 0 },
    }),
    id: 'ordinary-text',
  };
  ordinary.components.text!.doc = textDoc('BASE');

  await doc.atomic('seed nested Slice text occurrences', () => {
    graph.addNode(outerSet);
    graph.addNode(outerVariant, outerSet.id);
    graph.addNode(leftNested, outerVariant.id);
    graph.addNode(rightNested, outerVariant.id);
    graph.addNode(innerSet);
    graph.addNode(innerVariant, innerSet.id);
    graph.addNode(sourceText, innerVariant.id);
    graph.addNode(root);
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

function darkInk(image: ImageData, x0: number, x1: number): number {
  let count = 0;
  for (let y = 0; y < image.height; y += 1) {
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

async function expectDistinctNestedText(svg: string): Promise<void> {
  expect(svg).toContain(`>${LEFT_TEXT}</tspan>`);
  expect(svg).toContain(`>${RIGHT_TEXT}</tspan>`);
  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([210, 60]);
  const left = darkInk(image, 0, 100);
  const right = darkInk(image, 110, 210);
  expect(left).toBeGreaterThan(0);
  expect(right).toBeGreaterThan(left * 3);
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice nested instance text occurrence export', () => {
  it('editor renders distinct normalized text values from one outer owner', async () => {
    const { slice } = await setup();
    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    await expectDistinctNestedText(result.data!.svg!);
  });

  it('plugin matches the editor for nested normalized text values', async () => {
    const { doc, slice } = await setup();
    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: true,
    });

    expect(typeof svg).toBe('string');
    await expectDistinctNestedText(svg as string);
  });

  it('ordinary non-Slice SVG keeps its base text', async () => {
    const { ordinary } = await setup();
    const result = await runExport({
      nodeId: ordinary.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).toContain('>BASE</tspan>');
    expect(result.data!.svg).not.toContain(`>${LEFT_TEXT}</tspan>`);
    expect(result.data!.svg).not.toContain(`>${RIGHT_TEXT}</tspan>`);
  });
});
