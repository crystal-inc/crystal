import { it, expect, vi } from 'vitest';

it('loads one HarfBuzz instance across cold, concurrent and warm callers', async () => {
  vi.resetModules();
  const { loadHarfBuzz, getHarfBuzz } =
    await import('../../../../src/shapes/text/harfbuzzjs/loader');
  expect(getHarfBuzz()).toBeNull();

  const first = loadHarfBuzz();
  const concurrent = loadHarfBuzz();
  const [harfbuzz, other] = await Promise.all([first, concurrent]);
  expect(other).toBe(harfbuzz);
  expect(typeof harfbuzz.Blob).toBe('function');
  expect(typeof harfbuzz.Face).toBe('function');
  expect(typeof harfbuzz.Font).toBe('function');
  expect(getHarfBuzz()).toBe(harfbuzz);
  await expect(loadHarfBuzz()).resolves.toBe(harfbuzz);
});
