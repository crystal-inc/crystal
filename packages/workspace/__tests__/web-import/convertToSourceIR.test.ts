import { describe, expect, it } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { WorkspaceTesting } from '../../src/testing';
import { finalizeSourceImport } from '../../src/operations';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';
import { computeImageHash } from '@repo/shared';
import {
  sampleTree,
  SAMPLE_ASSET_DATA_URL,
} from '../../src/web-import/testing';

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
  const child = (name: string, assetId: string) => ({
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
    expect(ir.assets.get(expectedHash)).toEqual(
      dataUrlBytes(SAMPLE_ASSET_DATA_URL),
    );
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
    expect(
      ir.warnings.some((w) =>
        w.reason.includes('Image asset missing for "Broken image"'),
      ),
    ).toBe(true);
  });
});

/** A single image layer under a frame root, with a hand-built asset payload. */
function imageUnderFrame(
  name: string,
  assetId: string,
  assets: WebImportLayerTree['assets'],
): WebImportLayerTree {
  return {
    root: {
      kind: 'frame',
      name: 'Root',
      rect: { x: 0, y: 0, width: 200, height: 200 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [
        {
          kind: 'image',
          name,
          rect: { x: 0, y: 0, width: 50, height: 50 },
          opacity: 1,
          fills: [],
          cornerRadius: 0,
          assetId,
        },
      ],
    },
    assets,
  };
}

describe('convertWebLayersToSourceIR — asset failure diagnostics (never-silent)', () => {
  it('reports a malformed data URL (invalid base64) as a typed node-located warning and continues', async () => {
    // A malformed base64 payload makes `atob` throw — the resolver must NOT crash
    // the import; the bad image is dropped, everything else survives.
    const tree = imageUnderFrame('Broken photo', 'bad', [
      { id: 'bad', dataUrl: 'data:image/png;base64,@@@not-base64@@@' },
    ]);

    const ir = await convertWebLayersToSourceIR(tree);
    const page = ir.pages[0]!;

    // The rest of the tree imported (root frame + the image node still exist).
    const imageNode = page.nodes.find((n) => n.name === 'Broken photo')!;
    expect(page.nodes.find((n) => n.name === 'Root')).toBeDefined();
    expect(imageNode).toBeDefined();
    // No asset was staged for the undecodable image.
    expect(page.imageNodeAssets.has(imageNode.id)).toBe(false);
    expect(ir.assets.size).toBe(0);
    // A typed, node-located diagnostic names the decode failure.
    expect(
      ir.warnings.some(
        (w) =>
          w.nodeId === imageNode.id &&
          w.feature === 'asset' &&
          /could not be decoded/i.test(w.reason) &&
          /base64/i.test(w.reason),
      ),
    ).toBe(true);
  });

  it('reports a data URL missing its "," separator (silent-drop path) as a typed warning', async () => {
    const tree = imageUnderFrame('No comma', 'nc', [
      { id: 'nc', dataUrl: 'data:image/png;base64' },
    ]);

    const ir = await convertWebLayersToSourceIR(tree);
    const imageNode = ir.pages[0]!.nodes.find((n) => n.name === 'No comma')!;
    expect(ir.assets.size).toBe(0);
    expect(
      ir.warnings.some(
        (w) =>
          w.nodeId === imageNode.id &&
          w.feature === 'asset' &&
          /could not be decoded/i.test(w.reason),
      ),
    ).toBe(true);
  });

  it('reports a blob: URL src (unresolvable post-capture) as a typed node-located warning', async () => {
    // A blob URL can't survive capture — the asset bytes are gone. It reaches the
    // node's image src verbatim; the resolver must report it, not silently skip.
    const tree = imageUnderFrame('Blob image', 'b', [
      { id: 'b', dataUrl: 'blob:https://example.com/abc-123' },
    ]);

    const ir = await convertWebLayersToSourceIR(tree);
    const imageNode = ir.pages[0]!.nodes.find((n) => n.name === 'Blob image')!;
    expect(ir.assets.size).toBe(0);
    expect(
      ir.warnings.some(
        (w) =>
          w.nodeId === imageNode.id &&
          w.feature === 'asset' &&
          /blob/i.test(w.reason),
      ),
    ).toBe(true);
  });

  it('reports a missing asset with the offending node id (mode 4)', async () => {
    const tree = imageUnderFrame('Missing photo', 'missing-asset', []);

    const ir = await convertWebLayersToSourceIR(tree);
    const imageNode = ir.pages[0]!.nodes.find(
      (n) => n.name === 'Missing photo',
    )!;
    expect(imageNode).toBeDefined();
    expect(
      ir.warnings.some(
        (w) =>
          w.nodeId === imageNode.id &&
          w.feature === 'asset' &&
          w.reason.includes('Image asset missing for "Missing photo"'),
      ),
    ).toBe(true);
  });
});

describe('web import → finalizeSourceImport', () => {
  it('stages the image into the doc registry + inserts the referencing node', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'web-import-finalize',
    });
    const page = doc.getPages()[0]!;

    const ir = await convertWebLayersToSourceIR(sampleTree);
    await finalizeSourceImport(doc, ir, { label: 'Import web page' });

    const expectedHash = computeImageHash(dataUrlBytes(SAMPLE_ASSET_DATA_URL));
    expect(doc.getImage(expectedHash)).toEqual(
      dataUrlBytes(SAMPLE_ASSET_DATA_URL),
    );

    const imageNode = ir.pages[0]!.nodes.find((n) => n.type === 'image')!;
    expect(page.sceneGraph.getNode(imageNode.id)).toBeDefined();
  });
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
