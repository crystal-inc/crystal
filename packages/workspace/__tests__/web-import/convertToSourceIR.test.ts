import { describe, expect, it, vi } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { WorkspaceTesting } from '../../src/testing';
import { finalizeSourceImport } from '../../src/operations';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';
import { computeImageHash } from '@repo/shared';
import {
  sampleTree,
  SAMPLE_ASSET_DATA_URL,
  SAMPLE_ASSET_ID,
} from '../../src/web-import/testing';

/** Decode a base64 `data:` URL body to raw bytes (mirrors the converter's decode). */
function dataUrlBytes(dataUrl: string): Uint8Array {
  const body = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

describe('convertWebLayersToSourceIR', () => {
  it('stages one content-addressed image for duplicate source assets and finalizes both nodes', async () => {
    const source = structuredClone(sampleTree);
    const root = source.root;
    if (root.kind !== 'frame') throw new Error('Expected the authored frame');
    const original = root.children.find((node) => node.kind === 'image');
    if (!original) throw new Error('Expected the authored image');
    root.children.push({
      ...original,
      name: 'Repeated photo',
      assetId: 'copy',
    });
    source.assets.push({ id: 'copy', dataUrl: SAMPLE_ASSET_DATA_URL });
    const ir = await convertWebLayersToSourceIR(source);
    expect(ir.pages).toHaveLength(1);
    const importedPage = ir.pages[0]!;
    expect(importedPage.nodes.length).toBeGreaterThan(1);
    expect(importedPage.rootIds).toHaveLength(1);

    const bytes = dataUrlBytes(SAMPLE_ASSET_DATA_URL);
    // SHA-256 of the PNG bytes authored in the fixture, independent of the importer.
    const expectedHash =
      'a7c3b756173296d4b5f895b8d4e559640db80a573b3c639b788537b7c627971e';
    const images = importedPage.nodes.filter((node) => node.type === 'image');
    expect(images.map((node) => node.name)).toEqual([
      'Hero photo',
      'Repeated photo',
    ]);
    expect(ir.assets.size).toBe(1);
    expect(ir.assets.get(expectedHash)).toEqual(bytes);
    expect(importedPage.imageNodeAssets.size).toBe(2);
    for (const image of images) {
      expect(importedPage.imageNodeAssets.get(image.id)).toBe(expectedHash);
      expect(image.components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
    }

    const doc = await WorkspaceTesting.open({
      workspaceId: 'web-import-finalize',
    });
    const stage = vi.spyOn(doc, 'stageBinaryResourcesForAtomic');
    try {
      const page = doc.getPages()[0]!;
      expect(doc.hasImage(expectedHash)).toBe(false);
      await finalizeSourceImport(doc, ir, { label: 'Import web page' });
      expect(stage).toHaveBeenCalledExactlyOnceWith({
        fonts: [],
        images: [{ id: expectedHash, bytes }],
      });
      expect(doc.getImage(expectedHash)).toEqual(bytes);
      expect(
        images.map(
          (image) => page.sceneGraph.getNode(image.id)?.components.image?.src,
        ),
      ).toEqual([expectedHash, expectedHash]);
    } finally {
      stage.mockRestore();
      await doc.destroy();
    }
  });
});

it('reports each broken image on its own node and still stages a later valid image', async () => {
  const cases = [
    {
      name: 'Broken photo',
      assetId: 'bad',
      reason: /could not be decoded.*base64/i,
    },
    { name: 'No comma', assetId: 'nc', reason: /could not be decoded/i },
    {
      name: 'Blob image',
      assetId: 'blob',
      reason:
        'Image source could not be staged for "Blob image" — unsupported "blob:" URL (expected a data: URL); blob URLs do not survive capture',
    },
    {
      name: 'Missing photo',
      assetId: 'missing',
      reason: /Image asset missing for "Missing photo"/,
    },
  ];
  const image = (
    name: string,
    assetId: string,
  ): WebImportLayerTree['root'] => ({
    kind: 'image',
    name,
    rect: { x: 0, y: 0, width: 50, height: 50 },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    assetId,
  });
  const ir = await convertWebLayersToSourceIR({
    root: {
      kind: 'frame',
      name: 'Root',
      rect: { x: 0, y: 0, width: 200, height: 200 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [
        ...cases.map(({ name, assetId }) => image(name, assetId)),
        image('Valid photo', SAMPLE_ASSET_ID),
      ],
    },
    assets: [
      { id: 'bad', dataUrl: 'data:image/png;base64,@@@not-base64@@@' },
      { id: 'nc', dataUrl: 'data:image/png;base64' },
      { id: 'blob', dataUrl: 'blob:https://example.com/abc-123' },
      { id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL },
    ],
  });
  const page = ir.pages[0]!;
  expect(page.nodes.some((node) => node.name === 'Root')).toBe(true);
  for (const { name, reason } of cases) {
    const node = page.nodes.find((node) => node.name === name);
    if (!node) throw new Error(`Missing image layer: ${name}`);
    expect.soft(page.imageNodeAssets.has(node.id), name).toBe(false);
    expect.soft(ir.warnings, name).toContainEqual(
      expect.objectContaining({
        nodeId: node.id,
        feature: 'asset',
        reason:
          typeof reason === 'string' ? reason : expect.stringMatching(reason),
      }),
    );
  }
  const survivor = page.nodes.find((node) => node.name === 'Valid photo');
  if (!survivor) throw new Error('Expected the later valid image');
  const bytes = dataUrlBytes(SAMPLE_ASSET_DATA_URL);
  const hash = computeImageHash(bytes);
  expect([...page.imageNodeAssets]).toEqual([[survivor.id, hash]]);
  expect([...ir.assets]).toEqual([[hash, bytes]]);
});

it('preserves exact source fonts and editable text through workspace finalization', async () => {
  const bytes = new Uint8Array([0, 1, 0, 0, 7, 9]);
  const sourceFamily = 'Custom Source Sans';
  const tree = {
    root: {
      kind: 'frame',
      name: 'Page',
      rect: { x: 0, y: 0, width: 400, height: 300 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [
        {
          kind: 'text',
          name: 'Editable heading',
          rect: { x: 20, y: 20, width: 300, height: 40 },
          opacity: 1,
          fills: [],
          cornerRadius: 0,
          text: {
            characters: 'Editable heading',
            fontFamily: sourceFamily,
            fontSize: 32,
            color: { r: 0, g: 0, b: 0, a: 1 },
          },
        },
      ],
    },
    assets: [],
    fonts: [
      {
        family: sourceFamily,
        weight: 400,
        italic: false,
        dataUrl: 'data:font/ttf;base64,AAEAAAcJ',
      },
    ],
  } satisfies WebImportLayerTree & {
    fonts: {
      family: string;
      weight: number;
      italic: boolean;
      dataUrl: string;
    }[];
  };
  const ir = await convertWebLayersToSourceIR(tree, {
    resolveFontFamily: () => 'Inter',
  });
  const doc = await WorkspaceTesting.open({
    workspaceId: 'web-source-font-bridge',
  });
  try {
    await finalizeSourceImport(doc, ir, { label: 'Import editable page' });
    const fonts = doc.getFonts();
    expect(fonts).toHaveLength(1);
    expect(fonts[0]!.bytes).toEqual(bytes);
    expect(fonts[0]!.family).toContain(sourceFamily);
    expect(fonts[0]!.family).not.toBe('Inter');
    const text = ir.pages[0]!.nodes.find((node) => node.type === 'text');
    expect(text).toBeDefined();
    expect(JSON.stringify(text!.components.text!.doc.toJSON())).toContain(
      fonts[0]!.family,
    );
    expect(JSON.stringify(text!.components.text!.doc.toJSON())).toContain(
      'Editable heading',
    );
    expect(ir.pages[0]!.nodes.some((node) => node.type === 'image')).toBe(
      false,
    );
  } finally {
    doc.destroy();
  }
});

it('positions measured text at its CSS line box without applying line leading twice', async () => {
  const tree: WebImportLayerTree = {
    root: {
      kind: 'frame',
      name: 'Heading container',
      rect: { x: 0, y: 0, width: 500, height: 200 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [
        {
          kind: 'text',
          name: 'Agentic',
          rect: { x: 0, y: -10, width: 196, height: 83 },
          opacity: 1,
          fills: [],
          cornerRadius: 0,
          text: {
            measured: true,
            characters: 'Agentic',
            fontSize: 64,
            fontFamily: 'GeistSans',
            lineHeight: { unit: 'px', value: 64 },
            color: { r: 0, g: 0, b: 0, a: 1 },
          },
        },
      ],
    },
    assets: [],
  };
  const ir = await convertWebLayersToSourceIR(tree);
  const text = ir.pages[0]!.nodes.find((node) => node.type === 'text');
  expect(text!.components.transform.y).toBe(-0.5);
  expect(JSON.stringify(text!.components.text!.doc.toJSON())).toContain('64');
});
