import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeTypeface = { delete: ReturnType<typeof vi.fn> };
type FakeFontFace = {
  family: string;
  source: ArrayBuffer;
  load: ReturnType<typeof vi.fn>;
};

let makeTypeface: ReturnType<typeof vi.fn>;
let fontFaceCtor: ReturnType<typeof vi.fn>;
let documentFontsAdd: ReturnType<typeof vi.fn>;
let documentFontsDelete: ReturnType<typeof vi.fn>;

async function importRegistry() {
  return import('../../../../src/shapes/text/canvaskit/fontRegistry');
}

describe('Font registry', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('canvaskit-wasm');
    vi.doUnmock('canvaskit-wasm/bin/canvaskit.wasm?url');

    makeTypeface = vi.fn((_buf: ArrayBuffer): FakeTypeface => ({ delete: vi.fn() }));
    const fakeCanvasKit = { Typeface: { MakeTypefaceFromData: makeTypeface } };
    vi.doMock('canvaskit-wasm', () => ({ default: vi.fn(async () => fakeCanvasKit) }));
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));

    fontFaceCtor = vi.fn(
      (family: string, source: ArrayBuffer): FakeFontFace => ({
        family,
        source,
        load: vi.fn().mockResolvedValue({ family }),
      }),
    );
    documentFontsAdd = vi.fn();
    documentFontsDelete = vi.fn();

    vi.stubGlobal('FontFace', fontFaceCtor);
    // jsdom already has a `document` global. Patch only the `fonts` slot so the
    // rest of the DOM stays intact for any other code under test.
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: documentFontsAdd, delete: documentFontsDelete },
    });
  });

  it('registers a font binary and returns deterministic hash', async () => {
    const { registerFont, getFontHash } = await importRegistry();
    const buf = new Uint8Array([0, 1, 2, 3]).buffer;
    const h1 = await registerFont('Inter', buf);
    const h2 = await registerFont('Inter', buf);
    expect(h1).toBe(h2);
    expect(getFontHash('Inter')).toBe(h1);
    // SHA-256 hex is 64 chars.
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('same buffer registered twice does not re-add to document.fonts', async () => {
    const { registerFont } = await importRegistry();
    const buf = new Uint8Array([1, 2, 3]).buffer;
    await registerFont('A', buf);
    await registerFont('A', buf);
    expect(fontFaceCtor).toHaveBeenCalledTimes(1);
    expect(documentFontsAdd).toHaveBeenCalledTimes(1);
    expect(makeTypeface).toHaveBeenCalledTimes(1);
  });

  it('replacing same family with different buffer rotates the hash + removes old FontFace', async () => {
    const { registerFont, getFontHash } = await importRegistry();
    const buf1 = new Uint8Array([1]).buffer;
    const buf2 = new Uint8Array([2]).buffer;
    const h1 = await registerFont('A', buf1);
    const firstFontFace = fontFaceCtor.mock.results[0]?.value as FakeFontFace;
    const firstTypeface = makeTypeface.mock.results[0]?.value as FakeTypeface;
    const h2 = await registerFont('A', buf2);
    expect(h1).not.toBe(h2);
    expect(getFontHash('A')).toBe(h2);
    expect(documentFontsDelete).toHaveBeenCalledWith(firstFontFace);
    expect(firstTypeface.delete).toHaveBeenCalledTimes(1);
    expect(fontFaceCtor).toHaveBeenCalledTimes(2);
    expect(makeTypeface).toHaveBeenCalledTimes(2);
  });

  it('getRegistered returns null for unknown family', async () => {
    const { getRegistered } = await importRegistry();
    expect(getRegistered('Nonexistent')).toBeNull();
  });

  it('getAllRegistered returns a snapshot', async () => {
    const { registerFont, getAllRegistered } = await importRegistry();
    await registerFont('A', new Uint8Array([1]).buffer);
    await registerFont('B', new Uint8Array([2]).buffer);
    expect(getAllRegistered().map((r) => r.family).sort()).toEqual(['A', 'B']);
  });

  it('clearFontRegistry tears down FontFace and Typeface for every entry', async () => {
    const { registerFont, clearFontRegistry, getFontHash, getAllRegistered } = await importRegistry();
    await registerFont('A', new Uint8Array([1]).buffer);
    await registerFont('B', new Uint8Array([2]).buffer);
    const typefaceA = makeTypeface.mock.results[0]?.value as FakeTypeface;
    const typefaceB = makeTypeface.mock.results[1]?.value as FakeTypeface;

    clearFontRegistry();

    expect(documentFontsDelete).toHaveBeenCalledTimes(2);
    expect(typefaceA.delete).toHaveBeenCalledTimes(1);
    expect(typefaceB.delete).toHaveBeenCalledTimes(1);
    expect(getFontHash('A')).toBeNull();
    expect(getFontHash('B')).toBeNull();
    expect(getAllRegistered()).toEqual([]);
  });
});
