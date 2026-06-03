import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js Assets (the async load seam) + a trivial Texture so the cache
// runs in the node test env without WebGL.
const { loadMock } = vi.hoisted(() => ({ loadMock: vi.fn() }));
vi.mock('pixi.js', () => ({
  Assets: { load: loadMock },
  Texture: class {
    destroy = vi.fn();
  },
}));

import { ImageTextureCache } from '../../src/traits/ImageTextureCache';

// jsdom-less node env: stub the URL object-URL helpers the cache uses.
beforeEach(() => {
  loadMock.mockReset();
  (globalThis as { URL: typeof URL }).URL.createObjectURL = vi.fn(() => 'blob:fake');
  (globalThis as { URL: typeof URL }).URL.revokeObjectURL = vi.fn();
  // Blob may not exist in the node env — provide a minimal stand-in.
  if (typeof (globalThis as { Blob?: unknown }).Blob === 'undefined') {
    (globalThis as { Blob: unknown }).Blob = class {
      constructor(public parts: unknown[]) {}
    };
  }
});

describe('ImageTextureCache', () => {
  it('returns null while loading, then the texture + wakes the loop on resolve', async () => {
    const texture = {};
    loadMock.mockResolvedValue(texture);
    const cache = new ImageTextureCache();
    const bytes = new Uint8Array([1, 2, 3]);
    const requestRender = vi.fn();

    // First call: null (loading), one load kicked off.
    expect(cache.getOrLoad('h', () => bytes, requestRender)).toBeNull();
    expect(loadMock).toHaveBeenCalledTimes(1);
    expect(requestRender).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(requestRender).toHaveBeenCalledTimes(1));
    expect(cache.has('h')).toBe(true);
    expect(cache.getOrLoad('h', () => bytes, requestRender)).toBe(texture);
  });

  it('does not start a second load for the same hash while in flight', () => {
    loadMock.mockReturnValue(new Promise(() => {})); // never resolves
    const cache = new ImageTextureCache();
    const bytes = new Uint8Array([9]);
    const getBytes = vi.fn(() => bytes);

    cache.getOrLoad('h', getBytes, vi.fn());
    cache.getOrLoad('h', getBytes, vi.fn());

    expect(loadMock).toHaveBeenCalledTimes(1);
  });

  it('returns null and starts no load when bytes are unavailable', () => {
    const cache = new ImageTextureCache();
    expect(cache.getOrLoad('missing', () => null, vi.fn())).toBeNull();
    expect(loadMock).not.toHaveBeenCalled();
  });

  it('keeps showing the placeholder (no texture) if the bake rejects', async () => {
    loadMock.mockRejectedValue(new Error('corrupt'));
    const cache = new ImageTextureCache();
    const requestRender = vi.fn();

    expect(cache.getOrLoad('h', () => new Uint8Array([1]), requestRender)).toBeNull();
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalled());
    expect(cache.has('h')).toBe(false);
    // A subsequent call doesn't retry (hash stays "started").
    expect(cache.getOrLoad('h', () => new Uint8Array([1]), requestRender)).toBeNull();
    expect(loadMock).toHaveBeenCalledTimes(1);
  });
});
