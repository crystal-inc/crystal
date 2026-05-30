import { describe, it, expect, vi, beforeEach } from 'vitest';

const { fakeTexture } = vi.hoisted(() => ({ fakeTexture: { __fakeTexture: true } }));

vi.mock('pixi.js', () => ({
  Texture: { from: vi.fn(() => fakeTexture) },
}));

// Mock the DOM Image: setting `src` fires onload (or onerror) on the next microtask.
let outcome: 'load' | 'error' = 'load';
class MockImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = '';
  set src(v: string) {
    this._src = v;
    queueMicrotask(() => (outcome === 'load' ? this.onload?.() : this.onerror?.()));
  }
  get src(): string {
    return this._src;
  }
}

import { loadThumbnailTexture } from '../../src/rendering/helpers/loadThumbnailTexture';
import { Texture } from 'pixi.js';

describe('loadThumbnailTexture', () => {
  beforeEach(() => {
    vi.stubGlobal('Image', MockImage);
    outcome = 'load';
    (Texture.from as ReturnType<typeof vi.fn>).mockClear();
    (Texture.from as ReturnType<typeof vi.fn>).mockImplementation(() => fakeTexture);
  });

  it('resolves null for an empty url without touching Image/Texture', async () => {
    await expect(loadThumbnailTexture('')).resolves.toBeNull();
    expect(Texture.from).not.toHaveBeenCalled();
  });

  it('builds a Texture from the image once it loads', async () => {
    const t = await loadThumbnailTexture('data:image/png;base64,AAA');
    expect(t).toBe(fakeTexture);
    expect(Texture.from).toHaveBeenCalledTimes(1);
  });

  it('resolves null when the image fails to load', async () => {
    outcome = 'error';
    await expect(loadThumbnailTexture('data:image/png;base64,BAD')).resolves.toBeNull();
    expect(Texture.from).not.toHaveBeenCalled();
  });

  it('resolves null (does not throw) when Texture.from throws', async () => {
    (Texture.from as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(loadThumbnailTexture('data:image/png;base64,AAA')).resolves.toBeNull();
  });
});
