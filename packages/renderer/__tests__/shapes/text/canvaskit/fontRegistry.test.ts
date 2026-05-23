import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeTypeface = { delete: ReturnType<typeof vi.fn> };
type FakeFontFace = {
  family: string;
  source: ArrayBuffer;
  descriptors: { weight?: string; style?: string } | undefined;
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
      (
        family: string,
        source: ArrayBuffer,
        descriptors?: { weight?: string; style?: string },
      ): FakeFontFace => ({
        family,
        source,
        descriptors,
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

  it('replacing same (family, weight, italic) with different buffer rotates the hash + removes old FontFace', async () => {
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

  it('keys by (family, weight, italic) — registering Bold does not replace Regular', async () => {
    const { registerFont, getRegistered, getAllRegistered } = await importRegistry();
    const regular = new Uint8Array([1, 2, 3]).buffer;
    const bold = new Uint8Array([4, 5, 6]).buffer;
    const hReg = await registerFont('Inter', regular, { weight: 400 });
    const hBold = await registerFont('Inter', bold, { weight: 700 });

    // Both entries coexist — Bold did NOT replace Regular.
    expect(getAllRegistered()).toHaveLength(2);
    const reg = getRegistered('Inter', 400);
    const b = getRegistered('Inter', 700);
    expect(reg?.hash).toBe(hReg);
    expect(b?.hash).toBe(hBold);
    expect(reg?.weight).toBe(400);
    expect(b?.weight).toBe(700);
    // Both Typefaces were built.
    expect(makeTypeface).toHaveBeenCalledTimes(2);
    // Both FontFaces carry the right weight descriptor.
    const firstFace = fontFaceCtor.mock.results[0]?.value as FakeFontFace;
    const secondFace = fontFaceCtor.mock.results[1]?.value as FakeFontFace;
    expect(firstFace.descriptors).toEqual({ weight: '400', style: 'normal' });
    expect(secondFace.descriptors).toEqual({ weight: '700', style: 'normal' });
  });

  it('keys italic separately from non-italic at the same weight', async () => {
    const { registerFont, getRegistered, getAllRegistered } = await importRegistry();
    const regular = new Uint8Array([1]).buffer;
    const italic = new Uint8Array([2]).buffer;
    await registerFont('Inter', regular, { weight: 400, italic: false });
    await registerFont('Inter', italic, { weight: 400, italic: true });
    expect(getAllRegistered()).toHaveLength(2);
    expect(getRegistered('Inter', 400, false)?.italic).toBe(false);
    expect(getRegistered('Inter', 400, true)?.italic).toBe(true);
    const italicFace = fontFaceCtor.mock.results[1]?.value as FakeFontFace;
    expect(italicFace.descriptors).toEqual({ weight: '400', style: 'italic' });
  });

  it('getNearestRegistered falls back by weight when exact not present', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    // Only register 400 and 700; ask for 500 / 600 / 900.
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, { weight: 700 });
    // 500 special-cases: try 500, then 400, then walk down — so 400 wins.
    expect(getNearestRegistered('Inter', 500)?.weight).toBe(400);
    // 600 ≥ 600 → search UP first → 700 wins.
    expect(getNearestRegistered('Inter', 600)?.weight).toBe(700);
    // 900 ≥ 600 → search UP first; nothing above 700 → walk DOWN → 700 wins.
    expect(getNearestRegistered('Inter', 900)?.weight).toBe(700);
    // Exact match still wins.
    expect(getNearestRegistered('Inter', 400)?.weight).toBe(400);
    expect(getNearestRegistered('Inter', 700)?.weight).toBe(700);
  });

  it('getNearestRegistered falls back italic → non-italic at same weight', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400, italic: false });
    await registerFont('Inter', new Uint8Array([2]).buffer, { weight: 700, italic: false });
    // Italic 400 isn't registered — fall back to non-italic 400 at same weight.
    const found = getNearestRegistered('Inter', 400, true);
    expect(found).not.toBeNull();
    expect(found?.italic).toBe(false);
    expect(found?.weight).toBe(400);
  });

  it('getNearestRegistered returns null when family is unknown', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer);
    expect(getNearestRegistered('Roboto', 400)).toBeNull();
    expect(getNearestRegistered('Roboto', 400, true)).toBeNull();
  });

  it('CSS Fonts Module L4 weight selection: target ≤500 prefers lower weights', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    // Register weights equidistant from 300 in both directions: 200 + 400.
    // The spec's "≤500" rule says walk DOWN first, so 200 must win even
    // though 400 is the same |Δ| away.
    await registerFont('F', new Uint8Array([1]).buffer, { weight: 200 });
    await registerFont('F', new Uint8Array([2]).buffer, { weight: 400 });
    expect(getNearestRegistered('F', 300)?.weight).toBe(200);
  });

  it('CSS Fonts Module L4 weight selection: target ≥600 prefers higher weights', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    // Register only 600 + 800; target 700 is the same |Δ| from both. The
    // spec's "≥600" rule says walk UP first, so 800 must win.
    await registerFont('G', new Uint8Array([1]).buffer, { weight: 600 });
    await registerFont('G', new Uint8Array([2]).buffer, { weight: 800 });
    expect(getNearestRegistered('G', 700)?.weight).toBe(800);
  });

  it('CSS Fonts Module L4: target 400 prefers 500 over other neighbors', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    await registerFont('H', new Uint8Array([1]).buffer, { weight: 300 });
    await registerFont('H', new Uint8Array([2]).buffer, { weight: 500 });
    // Target 400 — spec says try 400 then 500 BEFORE the directional walk.
    expect(getNearestRegistered('H', 400)?.weight).toBe(500);
  });

  it('CSS Fonts Module L4: target 500 prefers 400 over other neighbors', async () => {
    const { registerFont, getNearestRegistered } = await importRegistry();
    await registerFont('I', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('I', new Uint8Array([2]).buffer, { weight: 700 });
    // Target 500 — spec says try 500 then 400 BEFORE the directional walk.
    // 500 not registered, so 400 wins (NOT 700 even though 700 is closer to
    // the upper end).
    expect(getNearestRegistered('I', 500)?.weight).toBe(400);
  });

  it('multi-subset: canonical + subset entries coexist under the same slot', async () => {
    const {
      registerFont,
      getRegisteredAllSubsets,
      getRegistered,
    } = await importRegistry();
    // Canonical bundled binary (no subset tag).
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    // Lazy-fetched latin-ext subset.
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    const all = getRegisteredAllSubsets('Inter', 400, false);
    expect(all).toHaveLength(2);
    // Canonical (no subsetTag) is the back-compat default.
    expect(getRegistered('Inter', 400, false)?.subsetTag).toBeUndefined();
  });

  it('getCoveringFont routes per codepoint: latin-ext subset wins over canonical for ą', async () => {
    const { registerFont, getCoveringFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    // 'ą' = U+0105 — covered by latin-ext.
    const winner = getCoveringFont('Inter', 400, false, 0x0105);
    expect(winner?.subsetTag).toBe('latin-ext');
    // 'A' = U+0041 — not covered by latin-ext → falls back to canonical.
    const fallback = getCoveringFont('Inter', 400, false, 0x0041);
    expect(fallback?.subsetTag).toBeUndefined();
  });

  it('getCoveringFont returns null when no entry exists for the family', async () => {
    const { getCoveringFont } = await importRegistry();
    expect(getCoveringFont('Unknown', 400, false, 0x0041)).toBeNull();
  });

  it('browser FontFace gets unicodeRange descriptor when subsetTag provided', async () => {
    const { registerFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([3]).buffer, {
      weight: 400,
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    const lastCall = fontFaceCtor.mock.calls[fontFaceCtor.mock.calls.length - 1]!;
    const descriptors = lastCall[2] as { unicodeRange?: string };
    expect(descriptors.unicodeRange).toBe('U+0400-04FF');
  });

  it('re-registering the same subsetTag with different buffer tears down the previous entry', async () => {
    const { registerFont, getRegisteredAllSubsets } = await importRegistry();
    await registerFont('Inter', new Uint8Array([10]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([1]).buffer, {
      weight: 400,
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    // Canonical + ONE cyrillic (the latest buffer), not two cyrillic entries.
    const all = getRegisteredAllSubsets('Inter', 400, false);
    const cyr = all.filter((e) => e.subsetTag === 'cyrillic');
    expect(cyr).toHaveLength(1);
    expect(all).toHaveLength(2);
  });

  it('getAllRegistered flattens canonical + subsets across all slots', async () => {
    const { registerFont, getAllRegistered } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    await registerFont('Inter', new Uint8Array([3]).buffer, { weight: 700 });
    // 2 entries at weight 400 + 1 at weight 700 = 3 total.
    expect(getAllRegistered()).toHaveLength(3);
  });
});
