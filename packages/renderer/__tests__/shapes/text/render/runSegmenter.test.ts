import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeTypeface = { delete: ReturnType<typeof vi.fn> };

async function importRegistry() {
  return import('../../../../src/shapes/text/canvaskit/fontRegistry');
}

async function importSegmenter() {
  return import('../../../../src/shapes/text/render/runSegmenter');
}

describe('segmentRunBySubset', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('canvaskit-wasm');
    vi.doUnmock('canvaskit-wasm/bin/canvaskit.wasm?url');

    const makeTypeface = vi.fn((_buf: ArrayBuffer): FakeTypeface => ({ delete: vi.fn() }));
    const fakeCanvasKit = { Typeface: { MakeTypefaceFromData: makeTypeface } };
    vi.doMock('canvaskit-wasm', () => ({ default: vi.fn(async () => fakeCanvasKit) }));
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));

    vi.stubGlobal(
      'FontFace',
      vi.fn((family: string) => ({ family, load: vi.fn().mockResolvedValue({ family }) })),
    );
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: vi.fn(), delete: vi.fn() },
    });
  });

  it('empty text → empty segments', async () => {
    const { segmentRunBySubset } = await importSegmenter();
    expect(segmentRunBySubset('', 'Inter', 400, false)).toEqual([]);
  });

  it('no registered family → empty segments (caller hits missing-font path)', async () => {
    const { segmentRunBySubset } = await importSegmenter();
    expect(segmentRunBySubset('Hello', 'Unregistered', 400, false)).toEqual([]);
  });

  it('all-Latin text under canonical Inter → single segment with bare alias', async () => {
    const { registerFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    const { segmentRunBySubset } = await importSegmenter();
    const segs = segmentRunBySubset('Hello', 'Inter', 400, false);
    expect(segs).toHaveLength(1);
    expect(segs[0]?.text).toBe('Hello');
    expect(segs[0]?.alias).toBe('Inter');
    expect(segs[0]?.entry.subsetTag).toBeUndefined();
  });

  it('Polish mixed with Latin → splits on subset boundary (canonical vs latin-ext)', async () => {
    const { registerFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    const { segmentRunBySubset } = await importSegmenter();
    // "Łaz" — Ł (U+0141, latin-ext), a (U+0061, canonical), z (U+007A, canonical)
    const segs = segmentRunBySubset('Łaz', 'Inter', 400, false);
    expect(segs).toHaveLength(2);
    expect(segs[0]?.text).toBe('Ł');
    expect(segs[0]?.alias).toBe('Inter::latin-ext');
    expect(segs[1]?.text).toBe('az');
    expect(segs[1]?.alias).toBe('Inter');
  });

  it('alternating coverage produces one segment per boundary', async () => {
    const { registerFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    const { segmentRunBySubset } = await importSegmenter();
    // "AłBł" — A (canonical), ł (latin-ext), B (canonical), ł (latin-ext)
    const segs = segmentRunBySubset('AłBł', 'Inter', 400, false);
    expect(segs.map((s) => s.text)).toEqual(['A', 'ł', 'B', 'ł']);
    expect(segs.map((s) => s.alias)).toEqual([
      'Inter',
      'Inter::latin-ext',
      'Inter',
      'Inter::latin-ext',
    ]);
  });

  it('uncovered codepoints fall back to canonical (notdef glyph rather than break)', async () => {
    const { registerFont } = await importRegistry();
    // Only canonical registered — no cyrillic subset.
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    const { segmentRunBySubset } = await importSegmenter();
    // "Hi Я" — Я (U+042F, Cyrillic) has no covering subset, falls to canonical.
    const segs = segmentRunBySubset('Hi Я', 'Inter', 400, false);
    expect(segs).toHaveLength(1);
    expect(segs[0]?.text).toBe('Hi Я');
    expect(segs[0]?.alias).toBe('Inter');
  });

  it('iterates codepoints (not UTF-16 units) so surrogate pairs stay intact', async () => {
    const { registerFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    const { segmentRunBySubset } = await importSegmenter();
    // '😀' is U+1F600 (4 UTF-8 bytes / surrogate pair). The for..of iterator
    // yields it as one element; without it the segmenter would split the
    // surrogate halves and produce two broken segments.
    const segs = segmentRunBySubset('a😀b', 'Inter', 400, false);
    expect(segs).toHaveLength(1);
    expect(segs[0]?.text).toBe('a😀b');
  });
});
