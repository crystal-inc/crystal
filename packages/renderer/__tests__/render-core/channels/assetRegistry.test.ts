// packages/renderer/__tests__/render-core/channels/assetRegistry.test.ts
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

/**
 * The asset-byte registry is the render-core ANALOG of the harfbuzz font
 * registry: it holds `src → encoded image bytes`, fires `onAssetRegistered`
 * when bytes land, and `ensureAssetLoaded(src)` fetches/decodes the bytes for a
 * src exactly once (coalesced). The `RenderCoreCanvasEngine` font-push twin
 * (`installAssetPush`) drives off `getAllRegisteredAssets()` + `onAssetRegistered`,
 * keyed by the SAME src the serializer interns (`assetIdFor`).
 */
async function importRegistry() {
  return import('../../../src/render-core/channels/assetRegistry');
}

/** A tiny 1×1 PNG as a base64 data URL — the data-URL decode path. */
const PNG_1x1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

describe('render-core asset registry', () => {
  beforeEach(async () => {
    vi.resetModules();
    const reg = await importRegistry();
    reg.clearAssetRegistry();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registerAsset stores bytes by src and getAllRegisteredAssets returns them', async () => {
    const reg = await importRegistry();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    reg.registerAsset('img-a', bytes);

    const all = reg.getAllRegisteredAssets();
    expect(all).toHaveLength(1);
    expect(all[0]!.src).toBe('img-a');
    expect(all[0]!.bytes).toBe(bytes);
  });

  it('onAssetRegistered fires for every newly-registered asset', async () => {
    const reg = await importRegistry();
    const seen: string[] = [];
    const off = reg.onAssetRegistered((entry) => seen.push(entry.src));

    reg.registerAsset('one', new Uint8Array([1]));
    reg.registerAsset('two', new Uint8Array([2]));

    expect(seen).toEqual(['one', 'two']);
    off();
    reg.registerAsset('three', new Uint8Array([3]));
    expect(seen).toEqual(['one', 'two']); // detached — no further fires
  });

  it('re-registering the same src replaces bytes and re-fires (stale-recovery)', async () => {
    const reg = await importRegistry();
    const seen: number[] = [];
    reg.onAssetRegistered((entry) => seen.push(entry.bytes.length));

    reg.registerAsset('img', new Uint8Array([1]));
    reg.registerAsset('img', new Uint8Array([1, 2, 3]));

    expect(reg.getAllRegisteredAssets()).toHaveLength(1);
    expect(reg.getAllRegisteredAssets()[0]!.bytes.length).toBe(3);
    expect(seen).toEqual([1, 3]);
  });

  it('ensureAssetLoaded decodes a base64 data URL into bytes (no fetch)', async () => {
    const reg = await importRegistry();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await reg.ensureAssetLoaded(PNG_1x1);

    const all = reg.getAllRegisteredAssets();
    expect(all).toHaveLength(1);
    expect(all[0]!.src).toBe(PNG_1x1);
    // First two bytes of a PNG are 0x89 0x50 ('\x89P').
    expect(all[0]!.bytes[0]).toBe(0x89);
    expect(all[0]!.bytes[1]).toBe(0x50);
    // A data URL must NOT hit the network.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('resolves document image bytes before trying URL loading', async () => {
    const reg = await importRegistry();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    reg.setAssetByteResolver((key) =>
      key === 'stored-image' ? new Uint8Array([7, 8, 9]) : null,
    );

    await reg.ensureAssetLoaded('stored-image');

    expect(reg.getAllRegisteredAssets()).toEqual([
      { src: 'stored-image', bytes: new Uint8Array([7, 8, 9]) },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ensureAssetLoaded fetches a non-data URL exactly once (coalesced)', async () => {
    const reg = await importRegistry();
    const bytes = new Uint8Array([9, 8, 7]);
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(0),
    });
    vi.stubGlobal('fetch', fetchSpy);

    // Two concurrent loads of the same src share one fetch.
    await Promise.all([
      reg.ensureAssetLoaded('https://example.com/a.png'),
      reg.ensureAssetLoaded('https://example.com/a.png'),
    ]);
    // A third after resolution is a no-op (already registered).
    await reg.ensureAssetLoaded('https://example.com/a.png');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const all = reg.getAllRegisteredAssets();
    expect(all).toHaveLength(1);
    expect(Array.from(all[0]!.bytes)).toEqual([9, 8, 7]);
  });

  it('ensureAssetLoaded ignores an empty src and swallows fetch failure', async () => {
    const reg = await importRegistry();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );

    await reg.ensureAssetLoaded('');
    await reg.ensureAssetLoaded('https://example.com/missing.png');

    expect(reg.getAllRegisteredAssets()).toHaveLength(0);
  });
});
