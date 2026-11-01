import { expect, it } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { convertWebLayers } from '../../src/web-import/convertWebLayers';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';
import {
  SAMPLE_ASSET_DATA_URL,
  SAMPLE_ASSET_ID,
} from '../../src/web-import/testing';

it.each([true, false])(
  'keeps CSS background paint behind a transparent image without duplicating opacity or effects (clip=%s)',
  async (clipsContent) => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Painted image',
        assetId: SAMPLE_ASSET_ID,
        rect: { x: 30, y: 40, width: 48, height: 24 },
        rotation: 12,
        opacity: 0.6,
        cornerRadius: 4,
        clipsContent,
        fills: [{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }],
        effects: [{ type: 'layer-blur', blur: 2 }],
        interaction: { sourceKey: 7, domId: 'logo' },
        imageFit: 'contain',
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, rootIds } = await convertWebLayers(tree);
    const owner = nodes.find((node) => node.id === rootIds[0])!;
    expect(owner.type).toBe('frame');
    expect(owner.components.transform).toMatchObject({
      x: 30,
      y: 40,
      width: 48,
      height: 24,
      rotation: 12,
    });
    expect(owner.components.fills?.fills.map((fill) => fill.paint)).toEqual([
      { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
    ]);
    expect(owner.components.appearance.opacity).toBe(0.6);
    expect(owner.components.children?.clipContent).toBe(clipsContent);
    expect(owner.components.effects?.effects).toHaveLength(1);
    const content = nodes.find((node) => node.parentId === owner.id)!;
    expect(content.type).toBe('image');
    expect(content.components.image).toMatchObject({
      src: SAMPLE_ASSET_DATA_URL,
      fit: 'contain',
    });
    expect(content.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 48,
      height: 24,
      rotation: 0,
    });
    expect(content.components.appearance.opacity).toBe(1);
    expect(content.components.effects?.effects ?? []).toEqual([]);
    expect(nodes).toHaveLength(2);
  },
);

it('stages painted image pixels once while retaining anchor references on the painted owner', async () => {
  const tree: WebImportLayerTree = {
    root: {
      kind: 'frame',
      name: 'Page',
      rect: { x: 0, y: 0, width: 200, height: 100 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [
        {
          kind: 'frame',
          name: 'Anchor',
          children: [],
          rect: { x: 0, y: 0, width: 80, height: 20 },
          opacity: 1,
          fills: [],
          cornerRadius: 0,
          interaction: {
            sourceKey: 1,
            href: 'https://example.test/#logo',
            documentUrl: 'https://example.test/',
          },
        },
        {
          kind: 'image',
          name: 'Painted logo',
          assetId: SAMPLE_ASSET_ID,
          rect: { x: 100, y: 0, width: 100, height: 100 },
          opacity: 1,
          cornerRadius: 0,
          fills: [{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }],
          interaction: { sourceKey: 2, domId: 'logo' },
        },
      ],
    },
    assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
  };
  const ir = await convertWebLayersToSourceIR(tree, { inferAutoLayout: false });
  const page = ir.pages[0]!;
  const owner = page.nodes.find((node) => node.name === 'Painted logo')!;
  const pixels = page.nodes.find((node) => node.parentId === owner.id)!;
  const anchor = page.nodes.find((node) => node.name === 'Anchor')!;
  expect(anchor.components.behavior?.entries[0]?.nodeRefs).toEqual({
    target: owner.id,
  });
  expect(page.imageNodeAssets.size).toBe(1);
  expect(page.imageNodeAssets.has(pixels.id)).toBe(true);
  expect(ir.assets.size).toBe(1);
  expect(ir.warnings).toEqual([]);
});

it.each([true, false])(
  'diagnoses SVG aspect-fit on resize only for fluid source sizing (fluid=%s)',
  async (fluid) => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'SVG logo',
        assetId: 'svg',
        rect: { x: 0, y: 0, width: 300, height: 100 },
        opacity: 1,
        cornerRadius: 0,
        fills: [{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }],
        flow: {
          participation: 'flow',
          sizing: { horizontal: fluid ? 'fill' : 'fixed', vertical: 'fixed' },
        },
      },
      assets: [
        {
          id: 'svg',
          dataUrl: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" viewBox="0 0 300 100"><rect width="300" height="100" fill="red"/></svg>')}`,
        },
      ],
    };
    const result = await convertWebLayers(tree, { inferAutoLayout: false });
    expect(result.warnings).toEqual(
      fluid
        ? [
            {
              nodeId: result.rootIds[0],
              feature: 'Web import',
              reason:
                'SVG image aspect-fit when resized is limited by native constraints; preserved the captured editable view for "SVG logo"',
            },
          ]
        : [],
    );
    expect(result.nodes.some((node) => node.type === 'path')).toBe(true);
    expect(result.nodes.some((node) => node.type === 'image')).toBe(false);
  },
);
