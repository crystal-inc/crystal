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

const redFill = {
  paint: {
    type: 'solid' as const,
    color: { r: 1, g: 0, b: 0, a: 1 },
  },
  opacity: 1,
  visible: true,
};

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `slice-svg-root-opacity-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);

  const componentSet = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: { defaultVariantId: 'opacity-variant', variantAxes: [] },
    }),
    id: 'opacity-set',
  };
  const variant = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { opacity: 0.3 },
      componentVariant: { coordinates: {} },
      fills: { fills: [redFill] },
    }),
    id: 'opacity-variant',
  };
  const opaqueInstance = {
    ...createInstanceNode({
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      componentSetId: componentSet.id,
      variantId: variant.id,
    }),
    id: 'opaque-instance',
  };
  const halfInstanceBase = createInstanceNode({
    transform: { x: 50, y: 0, width: 40, height: 40, rotation: 0 },
    componentSetId: componentSet.id,
    variantId: variant.id,
  });
  const halfInstance = {
    ...halfInstanceBase,
    id: 'half-instance',
    components: {
      ...halfInstanceBase.components,
      appearance: {
        ...halfInstanceBase.components.appearance,
        opacity: 0.5,
      },
    },
  };
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 90, height: 40, rotation: 0 },
    }),
    id: 'slice',
    name: 'Instance root opacity',
  };

  await doc.atomic('seed instance root opacity Slice', () => {
    graph.addNode(componentSet);
    graph.addNode(variant, componentSet.id);
    graph.addNode(opaqueInstance);
    graph.addNode(halfInstance);
    graph.addNode(slice);
  });

  cleanups.push(() => {
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph, slice };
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

function alphaAt(image: ImageData, x: number, y: number): number {
  return image.data[(y * image.width + x) * 4 + 3]!;
}

async function expectRasterPdfOpacityParity(svg: string): Promise<void> {
  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([90, 40]);

  // Raster and independently rendered PDF compose these same occurrence
  // opacities as 0.3 × 1.0 and 0.3 × 0.5 respectively.
  expect(alphaAt(image, 20, 20)).toBe(Math.round(255 * 0.3));
  expect(alphaAt(image, 70, 20)).toBe(Math.round(255 * 0.15));
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice SVG instance-root opacity export', () => {
  it('editor composes variant-root and physical instance opacity like raster and PDF', async () => {
    const { slice } = await setup();

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    await expectRasterPdfOpacityParity(result.data!.svg!);
  });

  it('plugin renders the same composed occurrence opacity', async () => {
    const { doc, slice } = await setup();

    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: false,
    });

    expect(typeof svg).toBe('string');
    await expectRasterPdfOpacityParity(svg as string);
  });

  it('ordinary non-Slice SVG keeps its existing node opacity', async () => {
    const { doc, graph } = await setup();
    const ordinary = {
      ...createNode('rect', {
        transform: { x: 4, y: 6, width: 20, height: 10, rotation: 0 },
        appearance: { opacity: 0.4 },
        fills: { fills: [redFill] },
      }),
      id: 'ordinary-opacity',
      name: 'Ordinary opacity',
    };
    await doc.atomic('add ordinary opacity control', () => {
      graph.addNode(ordinary);
    });

    const result = await runExport({
      nodeId: ordinary.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).toContain('opacity="0.4"');
    const image = await decodeSvg(result.data!.svg!);
    expect(alphaAt(image, 10, 5)).toBe(Math.round(255 * 0.4));
  });
});
