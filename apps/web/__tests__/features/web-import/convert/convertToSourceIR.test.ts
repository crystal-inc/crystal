import { describe, expect, it } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { convertWebLayersToSourceIR } from '@/features/web-import/convert/convertToSourceIR';
import { computeImageHash } from '@/features/plugin-host/core/ports/imageHash';
import { sampleTree, SAMPLE_ASSET_DATA_URL } from './fixtures/sampleTree';

/** Decode a base64 `data:` URL body to raw bytes (mirrors the converter's decode). */
function dataUrlBytes(dataUrl: string): Uint8Array {
  const body = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A frame root holding two image children that reference the SAME asset bytes. */
function twoIdenticalImagesTree(): WebImportLayerTree {
  const child = (name: string, assetId: string) =>
    ({
      kind: 'image' as const,
      name,
      rect: { x: 0, y: 0, width: 50, height: 50 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      assetId,
    });
  return {
    root: {
      kind: 'frame',
      name: 'Root',
      rect: { x: 0, y: 0, width: 200, height: 200 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [child('Photo A', 'a1'), child('Photo B', 'a2')],
    },
    // Two DISTINCT asset ids carrying byte-identical data URLs.
    assets: [
      { id: 'a1', dataUrl: SAMPLE_ASSET_DATA_URL },
      { id: 'a2', dataUrl: SAMPLE_ASSET_DATA_URL },
    ],
  };
}

describe('convertWebLayersToSourceIR', () => {
  it('produces a single page whose nodes are the converted forest', async () => {
    const ir = await convertWebLayersToSourceIR(sampleTree);

    expect(ir.pages).toHaveLength(1);
    expect(ir.pages[0]!.nodes.length).toBeGreaterThan(1);
    expect(ir.pages[0]!.rootIds).toHaveLength(1);
  });

  it('stages each image node bytes content-addressed + records the hash ref', async () => {
    const ir = await convertWebLayersToSourceIR(sampleTree);
    const page = ir.pages[0]!;

    const imageNode = page.nodes.find((n) => n.type === 'image');
    expect(imageNode).toBeDefined();

    const expectedHash = computeImageHash(dataUrlBytes(SAMPLE_ASSET_DATA_URL));
    // The bytes live once in the content-addressed asset store...
    expect(ir.assets.has(expectedHash)).toBe(true);
    expect(ir.assets.get(expectedHash)).toEqual(dataUrlBytes(SAMPLE_ASSET_DATA_URL));
    // ...and the image NODE references them via imageNodeAssets.
    expect(page.imageNodeAssets.get(imageNode!.id)).toBe(expectedHash);
    // The data-URL stays on the node as the transitional render channel (decision b).
    expect(imageNode!.components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
  });

  it('dedups byte-identical images to ONE asset entry', async () => {
    const ir = await convertWebLayersToSourceIR(twoIdenticalImagesTree());
    const page = ir.pages[0]!;

    const imageNodes = page.nodes.filter((n) => n.type === 'image');
    expect(imageNodes).toHaveLength(2);

    // One shared hash for both nodes; a single entry in the asset store.
    expect(ir.assets.size).toBe(1);
    const hashes = [...page.imageNodeAssets.values()];
    expect(hashes).toHaveLength(2);
    expect(new Set(hashes).size).toBe(1);
  });

  it('normalizes string warnings up to ImportWarning { feature, reason }', async () => {
    // An image node whose asset is missing → the converter emits a string warning.
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'image',
            name: 'Broken image',
            rect: { x: 0, y: 0, width: 50, height: 50 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            assetId: 'missing-asset',
          },
        ],
      },
      assets: [],
    };

    const ir = await convertWebLayersToSourceIR(tree);

    expect(ir.warnings.length).toBeGreaterThan(0);
    for (const warning of ir.warnings) {
      expect(typeof warning.feature).toBe('string');
      expect(warning.feature.length).toBeGreaterThan(0);
      expect(typeof warning.reason).toBe('string');
    }
    expect(ir.warnings.some((w) => w.reason.includes('Image asset missing for "Broken image"'))).toBe(
      true,
    );
  });
});

describe('web import → finalizeSourceImport', () => {
  it('stages the image into the doc registry + inserts the referencing node', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'web-import-finalize' });
    const page = doc.getPages()[0]!;

    const ir = await convertWebLayersToSourceIR(sampleTree);
    await finalizeSourceImport(doc, ir, { label: 'Import web page' });

    const expectedHash = computeImageHash(dataUrlBytes(SAMPLE_ASSET_DATA_URL));
    expect(doc.getImage(expectedHash)).toEqual(dataUrlBytes(SAMPLE_ASSET_DATA_URL));

    const imageNode = ir.pages[0]!.nodes.find((n) => n.type === 'image')!;
    expect(page.sceneGraph.getNode(imageNode.id)).toBeDefined();
  });
});
