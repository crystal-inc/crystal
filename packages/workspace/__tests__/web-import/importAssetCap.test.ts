import { describe, expect, it } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { convertWebLayers } from '../../src/web-import/convertWebLayers';
import { MAX_IMPORT_ASSET_BYTES } from '../../src/web-import/convertImage';

/**
 * Oversized imported image assets must FAIL GRACEFULLY — dropped + reported as a
 * typed warning, never staged unbounded into the node (which would persist a
 * giant data URL into the CRDT document / hand it to the renderer, and would
 * feed a giant SVG-as-image to `parseSvg`). A NEW cap
 * ({@link MAX_IMPORT_ASSET_BYTES}) enforces this.
 */

// One data-URL payload just over the cap, shared across cases. `prefix + payload`
// is a V8 cons-string (rope) — O(1), no copy — and only its `.length` is read on
// the drop path, so this allocates the ~32 MiB payload once, never flattens it.
const OVERSIZED_PAYLOAD = 'A'.repeat(MAX_IMPORT_ASSET_BYTES + 1);
const OVERSIZED_RASTER_URL = `data:image/png;base64,${OVERSIZED_PAYLOAD}`;
const OVERSIZED_SVG_URL = `data:image/svg+xml,${OVERSIZED_PAYLOAD}`;
const SMALL_RASTER_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('convertWebLayers — oversized asset cap', () => {
  it('drops an oversized raster image asset and reports it, keeping the node', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Huge photo',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'big',
      },
      assets: [{ id: 'big', dataUrl: OVERSIZED_RASTER_URL }],
    };

    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);

    // The node survives (no crash) as an empty-box image — the giant src is NOT staged.
    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBeFalsy();
    // The loss is surfaced, never silent — and NOT as a spurious "missing" note.
    expect(
      warnings.some(
        (w) =>
          w.feature === 'asset' &&
          /too large/i.test(w.reason) &&
          w.reason.includes('Huge photo'),
      ),
    ).toBe(true);
    expect(warnings.some((w) => /missing/i.test(w.reason))).toBe(false);
  });

  it('drops an oversized SVG-as-image asset WITHOUT decoding it to vectors', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Huge icon',
        rect: { x: 0, y: 0, width: 32, height: 32 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'bigsvg',
      },
      assets: [{ id: 'bigsvg', dataUrl: OVERSIZED_SVG_URL }],
    };

    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);

    // Dropped BEFORE the SVG decode: the node is NOT a decoded vector frame, and
    // there is no path child — parseSvg never saw the giant markup.
    expect(root?.type).toBe('image');
    expect(nodes.some((n) => n.type === 'path')).toBe(false);
    expect(
      warnings.some(
        (w) => w.feature === 'asset' && /too large/i.test(w.reason),
      ),
    ).toBe(true);
  });

  it('still imports a within-cap image asset (the cap does not reject normal assets)', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Normal photo',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'ok',
      },
      assets: [{ id: 'ok', dataUrl: SMALL_RASTER_URL }],
    };

    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);

    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBe(SMALL_RASTER_URL);
    expect(warnings).toEqual([]);
  });
});
