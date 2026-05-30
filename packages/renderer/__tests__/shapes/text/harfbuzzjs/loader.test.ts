import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('harfbuzzjs loader', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('getHarfBuzz returns null before loadHarfBuzz resolves', async () => {
    const { getHarfBuzz } = await import('../../../../src/shapes/text/harfbuzzjs/loader');
    expect(getHarfBuzz()).toBeNull();
  });

  it('loadHarfBuzz resolves with the harfbuzz module', async () => {
    const { loadHarfBuzz, getHarfBuzz } = await import(
      '../../../../src/shapes/text/harfbuzzjs/loader'
    );
    const hb = await loadHarfBuzz();
    expect(hb).toBeTruthy();
    expect(typeof hb.Blob).toBe('function');
    expect(typeof hb.Face).toBe('function');
    expect(typeof hb.Font).toBe('function');
    expect(getHarfBuzz()).toBe(hb);
  });

  it('concurrent loadHarfBuzz calls resolve to the same instance (no double-load)', async () => {
    const { loadHarfBuzz } = await import('../../../../src/shapes/text/harfbuzzjs/loader');
    const [hb1, hb2] = await Promise.all([loadHarfBuzz(), loadHarfBuzz()]);
    expect(hb1).toBe(hb2);
  });

  it('post-resolve loadHarfBuzz returns the cached instance', async () => {
    const { loadHarfBuzz } = await import('../../../../src/shapes/text/harfbuzzjs/loader');
    const first = await loadHarfBuzz();
    const second = await loadHarfBuzz();
    expect(second).toBe(first);
  });
});
