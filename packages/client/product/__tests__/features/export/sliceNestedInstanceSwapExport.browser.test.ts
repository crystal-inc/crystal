import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
// Browser Vitest cannot fetch HarfBuzz's sidecar wasm. This fixture contains no
// text, so keep the product provider wired while replacing only that external
// shaping boundary with an inert layout.
vi.mock('@repo/renderer/shapes/text/layout', () => ({
  layoutTextDoc: () => ({ lines: [] }),
}));
vi.mock('@repo/renderer/shapes/text/caretPosition', () => ({
  mapPMPosToLayout: () => ({ inlineStart: 0 }),
}));

import { WorkspaceTesting } from '@repo/workspace/testing';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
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
    workspaceId: `slice-svg-nested-swap-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);

  const originalSet = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: {
        defaultVariantId: 'original-variant',
        variantAxes: [],
      },
    }),
    id: 'original-set',
  };
  const originalVariant = {
    ...createNode('frame', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
      componentVariant: { coordinates: {} },
      fills: { fills: [fill(1, 0, 0)] },
      children: { clipContent: false },
    }),
    id: 'original-variant',
  };

  const swappedSet = {
    ...createNode('frame', {
      transform: { x: 600, y: 500, width: 40, height: 40, rotation: 0 },
      appearance: { visible: false },
      componentSet: {
        defaultVariantId: 'swapped-variant',
        variantAxes: [],
      },
    }),
    id: 'swapped-set',
  };
  const swappedVariant = {
    ...createNode('frame', {
      transform: { x: 600, y: 500, width: 40, height: 40, rotation: 0 },
      componentVariant: { coordinates: {} },
      fills: { fills: [fill(0, 0, 1)] },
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
    id: 'swapped-variant',
  };
  const swappedChild = {
    ...createNode('rect', {
      transform: { x: 25, y: 10, width: 30, height: 20, rotation: 0 },
      componentLayer: { id: componentLayerId('swapped-child') },
      fills: { fills: [fill(0, 1, 0)] },
    }),
    id: 'swapped-child',
  };

  const outerSetBase = createNode('frame', {
    transform: { x: 700, y: 500, width: 40, height: 40, rotation: 0 },
    appearance: { visible: false },
    componentSet: { defaultVariantId: 'outer-variant', variantAxes: [] },
  });
  const outerSet = {
    ...outerSetBase,
    id: 'outer-set',
    components: {
      ...outerSetBase.components,
      componentPropertyDefs: {
        definitions: [
          {
            id: 'icon-source',
            name: 'Icon source',
            type: 'instanceSwap' as const,
            defaultValue: swappedSet.id,
          },
        ],
      },
    },
  };
  const outerVariant = {
    ...createNode('frame', {
      transform: { x: 700, y: 500, width: 40, height: 40, rotation: 0 },
      componentVariant: { coordinates: {} },
      fills: { fills: [] },
      children: { clipContent: false },
    }),
    id: 'outer-variant',
  };
  const nestedBase = createInstanceNode({
    transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    componentSetId: originalSet.id,
    variantId: originalVariant.id,
  });
  const nested = {
    ...nestedBase,
    id: 'nested-instance',
    components: {
      ...nestedBase.components,
      componentLayer: { id: componentLayerId('icon') },
      componentPropertyRefs: { mainComponent: 'icon-source' },
    },
  };
  const outerInstance = {
    ...createInstanceNode({
      transform: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
      componentSetId: outerSet.id,
      variantId: outerVariant.id,
    }),
    id: 'outer-instance',
  };
  const slice = {
    ...createNode('slice', {
      transform: { x: 0, y: 0, width: 70, height: 60, rotation: 0 },
    }),
    id: 'slice',
    name: 'Nested swap',
  };

  await doc.atomic('seed nested Slice instance swap', () => {
    graph.addNode(originalSet);
    graph.addNode(originalVariant, originalSet.id);
    graph.addNode(swappedSet);
    graph.addNode(swappedVariant, swappedSet.id);
    graph.addNode(swappedChild, swappedVariant.id);
    graph.addNode(outerSet);
    graph.addNode(outerVariant, outerSet.id);
    graph.addNode(nested, outerVariant.id);
    graph.addNode(outerInstance);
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

function pixel(image: ImageData, x: number, y: number): readonly number[] {
  const offset = (y * image.width + x) * 4;
  return [...image.data.slice(offset, offset + 4)];
}

async function expectSelectedSwapBody(svg: string): Promise<void> {
  expect(svg).toContain('fill="#0000ff"');
  expect(svg).not.toContain('fill="#ff0000"');
  expect(svg).toContain('<feDropShadow');

  const image = await decodeSvg(svg);
  expect([image.width, image.height]).toEqual([70, 60]);
  const body = pixel(image, 15, 15);
  expect(body[2]).toBeGreaterThan(220);
  expect(body[0]).toBeLessThan(30);

  const clippedOverflow = pixel(image, 55, 15);
  expect(clippedOverflow[1]).toBeLessThan(80);
  expect(clippedOverflow[3]).toBeGreaterThan(0);
}

beforeEach(() => {
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
});

describe('Slice SVG nested instance-swap export', () => {
  it('editor renders the selected nested variant root body, clip, and effect', async () => {
    const { slice } = await setup();

    const result = await runExport({
      nodeId: slice.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    await expectSelectedSwapBody(result.data!.svg!);
  });

  it('plugin renders the same selected nested variant root body', async () => {
    const { doc, slice } = await setup();

    const svg = await createExportPort(doc).exportNode(slice.id, {
      format: 'svg',
      contentsOnly: false,
    });

    expect(typeof svg).toBe('string');
    await expectSelectedSwapBody(svg as string);
  });

  it('ordinary non-Slice SVG export keeps its existing subtree framing', async () => {
    const { doc, graph } = await setup();
    const ordinary = {
      ...createNode('rect', {
        transform: { x: 4, y: 6, width: 20, height: 10, rotation: 0 },
        fills: { fills: [fill(0.5, 0, 0.5)] },
      }),
      id: 'ordinary',
      name: 'Ordinary',
    };
    await doc.atomic('add ordinary export control', () => {
      graph.addNode(ordinary);
    });

    const result = await runExport({
      nodeId: ordinary.id,
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data!.svg).toContain('viewBox="0 0 20 10"');
    expect(result.data!.svg).toContain('fill="#800080"');
    expect(result.data!.svg).not.toContain('slice-crop');
  });
});
