import type { WebImportLayerTree } from '@repo/api-contracts';

/** A 1×1 transparent PNG data URL — a minimal valid asset payload. */
export const SAMPLE_ASSET_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

export const SAMPLE_ASSET_ID = 'asset-1';

/**
 * A representative tree: a frame root with a white solid fill, holding a text
 * child and an image child that references an asset by id.
 */
export const sampleTree: WebImportLayerTree = {
  root: {
    kind: 'frame',
    name: 'Root frame',
    rect: { x: 0, y: 0, width: 400, height: 300 },
    opacity: 1,
    fills: [{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }],
    cornerRadius: 0,
    children: [
      {
        kind: 'text',
        name: 'Greeting',
        rect: { x: 16, y: 16, width: 200, height: 40 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        text: {
          characters: 'Hello world',
          fontSize: 24,
          fontFamily: 'Inter',
          color: { r: 0.1, g: 0.1, b: 0.1, a: 1 },
        },
      },
      {
        kind: 'image',
        name: 'Hero photo',
        rect: { x: 16, y: 80, width: 200, height: 150 },
        opacity: 1,
        fills: [],
        cornerRadius: 8,
        assetId: SAMPLE_ASSET_ID,
      },
    ],
  },
  assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
};
