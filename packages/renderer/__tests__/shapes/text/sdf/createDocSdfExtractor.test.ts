import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RegisteredFont } from '../../../../src/shapes/text/harfbuzzjs/fontRegistry';

// Mock the inner modules so we can assert the composer wires them together
// as advertised — codepoint scan once per fire, per-typeface shape, returns
// the multi-typeface bucketed Map the prewarm expects.
const { scanMock, shapeMock, coveringMock } = vi.hoisted(() => ({
  scanMock: vi.fn(),
  shapeMock: vi.fn(),
  coveringMock: vi.fn(),
}));

vi.mock('../../../../src/shapes/text/fonts/scanDocCodepoints', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/shapes/text/fonts/scanDocCodepoints')
  >('../../../../src/shapes/text/fonts/scanDocCodepoints');
  return {
    ...actual,
    scanDocCodepoints: scanMock,
  };
});

vi.mock('../../../../src/shapes/text/harfbuzzjs/shapeCodepointsToGlyphs', () => ({
  shapeCodepointsToGlyphs: shapeMock,
}));

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/shapes/text/harfbuzzjs/fontRegistry')
  >('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
  return {
    ...actual,
    getCoveringFont: coveringMock,
  };
});

import { createDocSdfExtractor } from '../../../../src/shapes/text/sdf/createDocSdfExtractor';
import { fontTupleKey } from '../../../../src/shapes/text/fonts/scanDocCodepoints';
import { registerMsdfFont, clearMsdfRegistry } from '../../../../src/shapes/text/msdf/msdfFontRegistry';

function fakeEntry(family: string, weight: number, italic: boolean, subsetTag?: string): RegisteredFont {
  return {
    family,
    weight,
    italic,
    hash: subsetTag ?? 'canonical',
    face: {} as RegisteredFont['face'],
    font: {} as RegisteredFont['font'],
    fontFace: {} as RegisteredFont['fontFace'],
    buffer: new Uint8Array().buffer as ArrayBuffer,
    subsetTag,
  };
}

beforeEach(() => {
  scanMock.mockReset();
  shapeMock.mockReset();
  coveringMock.mockReset();
  clearMsdfRegistry();
});

describe('createDocSdfExtractor', () => {
  it('returns an async callable shaped for initSdfPrewarmHost', () => {
    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    expect(typeof extract).toBe('function');
    expect(scanMock).not.toHaveBeenCalled();
  });

  it('rescans the doc on every onFontRegistered fire so picker-added fonts find their codepoints', async () => {
    const interEntry = fakeEntry('Inter', 400, false);
    const robotoEntry = fakeEntry('Roboto', 400, false);
    const initialMap = new Map<string, Set<number>>();
    initialMap.set(fontTupleKey('Inter', 400, false), new Set([0x41]));
    const afterPickerMap = new Map<string, Set<number>>();
    afterPickerMap.set(fontTupleKey('Inter', 400, false), new Set([0x41]));
    afterPickerMap.set(fontTupleKey('Roboto', 400, false), new Set([0x42]));
    scanMock.mockReturnValueOnce(initialMap).mockReturnValueOnce(afterPickerMap);
    coveringMock.mockImplementation((family) =>
      family === 'Inter' ? interEntry : robotoEntry,
    );
    shapeMock.mockResolvedValue(new Map([[0x42, 99]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    await extract(interEntry);
    const result = await extract(robotoEntry);

    expect(scanMock).toHaveBeenCalledTimes(2);
    expect(shapeMock).toHaveBeenCalledTimes(2);
    // Result is bucketed by typeface — `getCoveringFont` returned robotoEntry,
    // so the single covering bucket maps to the Roboto codepoint→glyph map.
    expect(result.size).toBe(1);
    expect(result.get(robotoEntry)).toEqual(new Map([[0x42, 99]]));
  });

  it('returns an empty map when the tuple is absent from the codepoint scan (no shape call)', async () => {
    scanMock.mockReturnValueOnce(new Map<string, Set<number>>());
    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));
    expect(result).toEqual(new Map());
    expect(shapeMock).not.toHaveBeenCalled();
    expect(coveringMock).not.toHaveBeenCalled();
  });

  it('forwards each typeface bucket to shapeCodepointsToGlyphs separately', async () => {
    const robotoLatin = fakeEntry('Roboto', 700, true);
    const map = new Map<string, Set<number>>();
    const robotoCps = new Set([0x61, 0x62, 0x63]);
    map.set(fontTupleKey('Roboto', 700, true), robotoCps);
    scanMock.mockReturnValueOnce(map);
    coveringMock.mockReturnValue(robotoLatin);
    shapeMock.mockResolvedValueOnce(new Map([[0x61, 11], [0x62, 22], [0x63, 33]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(robotoLatin);

    expect(shapeMock).toHaveBeenCalledTimes(1);
    // Bucket built from coveringMock → all three codepoints land in robotoLatin's set.
    const [calledEntry, calledCps] = shapeMock.mock.calls[0]!;
    expect(calledEntry).toBe(robotoLatin);
    expect((calledCps as Set<number>).size).toBe(3);
    expect(result.size).toBe(1);
    expect(result.get(robotoLatin)).toEqual(new Map([[0x61, 11], [0x62, 22], [0x63, 33]]));
  });

  it('splits codepoints across multiple typefaces when subsets cover different ranges', async () => {
    // Roboto has two registered subsets: latin (canonical) covers 0x41
    // ('A'); latin-ext covers 0x17C ('ż'). The extractor buckets each
    // codepoint into the subset that covers it and shapes them
    // independently.
    const latin = fakeEntry('Roboto', 400, false);
    const latinExt = fakeEntry('Roboto', 400, false, 'latin-ext');
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Roboto', 400, false), new Set([0x41, 0x17c]));
    scanMock.mockReturnValueOnce(map);
    coveringMock.mockImplementation((_f, _w, _i, cp) =>
      cp === 0x41 ? latin : latinExt,
    );
    shapeMock.mockImplementation(async (entry: RegisteredFont, cps: Iterable<number>) => {
      const cpList = [...cps];
      if (entry === latin) return new Map(cpList.map((cp) => [cp, 65]));
      return new Map(cpList.map((cp) => [cp, 999]));
    });

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(latin);

    expect(result.size).toBe(2);
    expect(result.get(latin)).toEqual(new Map([[0x41, 65]]));
    expect(result.get(latinExt)).toEqual(new Map([[0x17c, 999]]));
    expect(shapeMock).toHaveBeenCalledTimes(2);
  });

  it('drops codepoints with no covering registered subset (silent .notdef fallback)', async () => {
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Roboto', 400, false), new Set([0x41, 0x4e2d])); // 'A' + CJK '中'
    scanMock.mockReturnValueOnce(map);
    const latin = fakeEntry('Roboto', 400, false);
    coveringMock.mockImplementation((_f, _w, _i, cp) => (cp === 0x41 ? latin : null));
    shapeMock.mockResolvedValueOnce(new Map([[0x41, 65]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(latin);

    expect(result.size).toBe(1);
    expect(result.get(latin)).toEqual(new Map([[0x41, 65]]));
    // CJK '中' had no covering subset — never made it into a bucket → never shaped.
    expect(shapeMock).toHaveBeenCalledTimes(1);
  });

  it('skips scan + shape entirely when STATIC MSDF already covers the tuple', async () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-Regular', source: 'static' });

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));

    expect(result).toEqual(new Map());
    expect(scanMock).not.toHaveBeenCalled();
    expect(shapeMock).not.toHaveBeenCalled();
  });

  it('still bakes dynamically for variants NOT covered by static MSDF', async () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-Regular', source: 'static' });
    const extraBold = fakeEntry('Inter', 800, false);
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Inter', 800, false), new Set([0x41]));
    scanMock.mockReturnValueOnce(map);
    coveringMock.mockReturnValue(extraBold);
    shapeMock.mockResolvedValueOnce(new Map([[0x41, 42]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(extraBold);

    expect(scanMock).toHaveBeenCalledTimes(1);
    expect(shapeMock).toHaveBeenCalledTimes(1);
    expect(result.get(extraBold)).toEqual(new Map([[0x41, 42]]));
  });

  it('RE-BAKES dynamic MSDF tuple when a new subset entry registers (ł/ś multi-line bug regression)', async () => {
    // Simulates the production flow that previously broke:
    //   1. Roboto canonical (latin) registers → prewarm bakes a Roboto MSDF
    //      → registerMsdfFont('Roboto', 400, false, source: 'dynamic')
    //   2. User types ł — subsetLoadObserver fetches latin-ext TTF and
    //      registerFont fires for the latin-ext entry.
    //   3. Prewarm's onFontRegistered fires the extractor with the latin-ext
    //      RegisteredFont. Previously the extractor checked `hasMsdfFont`
    //      and returned an empty map (because the canonical dynamic Roboto
    //      MSDF was already registered), blocking the re-bake — ł silently
    //      rendered as `.notdef`. Now the guard checks `source === 'static'`
    //      only, so dynamic-MSDF tuples can re-bake when a subset arrives.
    registerMsdfFont({ family: 'Roboto', weight: 400, italic: false, bitmapFontFamily: 'Roboto-Regular-MSDF', source: 'dynamic' });
    const latinExt = fakeEntry('Roboto', 400, false, 'latin-ext');
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Roboto', 400, false), new Set([0x142])); // ł
    scanMock.mockReturnValueOnce(map);
    coveringMock.mockReturnValue(latinExt);
    shapeMock.mockResolvedValueOnce(new Map([[0x142, 555]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(latinExt);

    // The extractor MUST scan + shape — previously this path silently
    // returned an empty map and the latin-ext bake never happened.
    expect(scanMock).toHaveBeenCalledTimes(1);
    expect(shapeMock).toHaveBeenCalledTimes(1);
    expect(result.get(latinExt)).toEqual(new Map([[0x142, 555]]));
  });
});
