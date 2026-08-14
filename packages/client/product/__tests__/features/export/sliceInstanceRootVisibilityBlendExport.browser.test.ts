import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
vi.mock('@repo/renderer/shapes/text/layout', () => ({
  layoutTextDoc: () => ({ lines: [] }),
}));
vi.mock('@repo/renderer/shapes/text/caretPosition', () => ({
  mapPMPosToLayout: () => ({ inlineStart: 0 }),
}));

import { WorkspaceTesting } from '@repo/workspace/testing';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { runExport } from '@/features/editor/core/operations/runExport';
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';
import { saveFile } from '@/platform/saveFile';

const cleanups: Array<() => void> = [];

const fill = (r: number, g: number, b: number) => ({
  paint: { type: 'solid' as const, color: { r, g, b, a: 1 } },
  opacity: 1,
  visible: true,
});

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-svg-root-appearance-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);

  const backdrop = {
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 190, height: 40, rotation: 0 },
      fills: { fills: [fill(0.4, 0.6, 0.8)] },
    }),
    id: 'blend-backdrop',
  };
  const screenReference = {
    ...createNode('group', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      appearance: { opacity: 0.5, blendMode: 'multiply' },
    }),
    id: 'screen-reference',
    name: 'Ordinary screen reference',
  };
  const screenReferenceBody = {
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      appearance: { blendMode: 'screen' },
      fills: { fills: [fill(1, 0, 0)] },
    }),
    id: 'screen-reference-body',
  };

  const blendSet = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'blend-variant', variantAxes: [] },
    }),
    id: 'blend-set',
  };
  const blendVariant = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { blendMode: 'screen' },
      componentVariant: { coordinates: {} },
      fills: { fills: [fill(1, 0, 0)] },
    }),
    id: 'blend-variant',
  };
  const screenInstanceBase = createInstanceNode({
    transform: { x: 50, y: 0, width: 40, height: 40, rotation: 0 },
    componentSetId: blendSet.id,
    variantId: blendVariant.id,
  });
  const screenInstance = {
    ...screenInstanceBase,
    id: 'screen-instance',
    components: {
      ...screenInstanceBase.components,
      appearance: {
        ...screenInstanceBase.components.appearance,
        opacity: 0.5,
        blendMode: 'multiply' as const,
      },
    },
  };

  const multiplyReference = {
    ...createNode('group', {
      transform: { x: 100, y: 0, width: 40, height: 40, rotation: 0 },
      appearance: { opacity: 0.7, blendMode: 'screen' },
    }),
    id: 'multiply-reference',
  };
  const multiplyReferenceBody = {
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      appearance: { blendMode: 'multiply' },
      fills: { fills: [fill(0, 1, 0)] },
    }),
    id: 'multiply-reference-body',
  };
  const multiplySet = {
    ...createNode('frame', {
      transform: { x: 700, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'multiply-variant', variantAxes: [] },
    }),
    id: 'multiply-set',
  };
  const multiplyVariant = {
    ...createNode('frame', {
      transform: { x: 700, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { blendMode: 'multiply' },
      componentVariant: { coordinates: {} },
      fills: { fills: [fill(0, 1, 0)] },
    }),
    id: 'multiply-variant',
  };
  const multiplyInstanceBase = createInstanceNode({
    transform: { x: 150, y: 0, width: 40, height: 40, rotation: 0 },
    componentSetId: multiplySet.id,
    variantId: multiplyVariant.id,
  });
  const multiplyInstance = {
    ...multiplyInstanceBase,
    id: 'multiply-instance',
    components: {
      ...multiplyInstanceBase.components,
      appearance: {
        ...multiplyInstanceBase.components.appearance,
        opacity: 0.7,
        blendMode: 'screen' as const,
      },
    },
  };

  const hiddenSet = {
    ...createNode('frame', {
      transform: { x: 600, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'hidden-variant', variantAxes: [] },
    }),
    id: 'hidden-set',
  };
  const hiddenVariant = {
    ...createNode('frame', {
      transform: { x: 600, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentVariant: { coordinates: {} },
      fills: { fills: [fill(0, 1, 0)] },
    }),
    id: 'hidden-variant',
  };
  const hiddenInstance = {
    ...createInstanceNode({
      transform: { x: 0, y: 50, width: 40, height: 40, rotation: 0 },
      componentSetId: hiddenSet.id,
      variantId: hiddenVariant.id,
    }),
    id: 'hidden-instance',
  };
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 190, height: 90, rotation: 0 },
    }),
    id: 'slice',
    name: 'Instance root appearance',
  };

  await doc.atomic('seed instance root appearance Slice', () => {
    graph.addNode(backdrop);
    graph.addNode(screenReference);
    graph.addNode(screenReferenceBody, screenReference.id);
    graph.addNode(blendSet);
    graph.addNode(blendVariant, blendSet.id);
    graph.addNode(screenInstance);
    graph.addNode(multiplyReference);
    graph.addNode(multiplyReferenceBody, multiplyReference.id);
    graph.addNode(multiplySet);
    graph.addNode(multiplyVariant, multiplySet.id);
    graph.addNode(multiplyInstance);
    graph.addNode(hiddenSet);
    graph.addNode(hiddenVariant, hiddenSet.id);
    graph.addNode(hiddenInstance);
    graph.addNode(slice);
  });

  cleanups.push(() => {
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, screenReference, slice };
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

function pixel(image: ImageData, x: number, y: number): readonly number[] {
  const offset = (y * image.width + x) * 4;
  return [...image.data.slice(offset, offset + 4)];
}

async function expectRasterPdfAppearanceParity(svg: string): Promise<void> {
  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([190, 90]);

  for (const [referenceX, instanceX] of [
    [20, 70],
    [120, 170],
  ] as const) {
    const ordinaryNestedBlend = pixel(image, referenceX, 20);
    const instanceNestedBlend = pixel(image, instanceX, 20);
    for (let channel = 0; channel < 4; channel += 1) {
      expect(
        Math.abs(instanceNestedBlend[channel]! - ordinaryNestedBlend[channel]!),
      ).toBeLessThanOrEqual(1);
    }
  }
  expect(pixel(image, 20, 70)[3]).toBe(0);
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice SVG instance-root visibility and blend export', () => {
  it('editor matches ordinary nested blend composition and prunes a hidden variant root', async () => {
    const { slice } = await setup();

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    await expectRasterPdfAppearanceParity(result.data!.svg!);
  });

  it('plugin matches the same visible occurrence appearance', async () => {
    const { doc, slice } = await setup();

    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: false,
    });

    expect(typeof svg).toBe('string');
    await expectRasterPdfAppearanceParity(svg as string);
  });

  it('ordinary non-Slice SVG keeps both authored blend scopes', async () => {
    const { screenReference } = await setup();

    const result = await runExport({
      nodeId: screenReference.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).toContain('mix-blend-mode:screen');
    expect(result.data!.svg).toContain('opacity="0.5"');
  });
});
