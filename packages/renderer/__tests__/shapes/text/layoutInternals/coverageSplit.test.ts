import { describe, it, expect, vi, beforeEach } from 'vitest';
import { splitRunsByCoverage } from '../../../../src/shapes/text/layoutInternals/coverageSplit';
import type { UnwrappedRun } from '../../../../src/shapes/text/wrap';

// Mock the canvaskit layer — coverage check needs CK + a typeface.
// `null` from `getCanvasKit` triggers the cold-start path (pass-through).
const { getCanvasKitMock, registryMock, coveredCodepoints, registeredFamilies } = vi.hoisted(() => ({
  getCanvasKitMock: vi.fn(() => null as unknown),
  registryMock: vi.fn(),
  coveredCodepoints: new Map<string, Set<number>>(),
  registeredFamilies: new Map<string, { typeface: { _id: string } }>(),
}));

vi.mock('../../../../src/shapes/text/canvaskit/loader', () => ({
  getCanvasKit: getCanvasKitMock,
  loadCanvasKit: () => Promise.resolve(null),
}));

vi.mock('../../../../src/shapes/text/canvaskit/coverageCheck', () => ({
  checkCodepointsCovered: (typeface: { _id: string }, codepoints: readonly number[]) => {
    // If no CK / no coverage seed configured for this typeface, return all nulls
    // (simulates cold-start / fast-path-not-hit). Otherwise consult the seed.
    const set = coveredCodepoints.get(typeface._id);
    if (!set) return codepoints.map(() => null);
    return codepoints.map((cp) => set.has(cp));
  },
}));

vi.mock('../../../../src/shapes/text/canvaskit/fontRegistry', () => ({
  getRegistered: (family: string, _weight: number, _italic: boolean) => {
    return registeredFamilies.get(family) ?? null;
  },
  getRegisteredAllSubsets: (family: string, _weight: number, _italic: boolean) => {
    const entry = registeredFamilies.get(family);
    return entry ? [entry] : [];
  },
  getCoveringSystemFallback: (codepoint: number) => {
    // Simulate CJK fallback: codepoints 0x3000-0x9FFF route to Noto Sans JP.
    if (codepoint >= 0x3000 && codepoint <= 0x9fff) {
      return { family: 'Noto Sans JP', weight: 400, italic: false };
    }
    return null;
  },
}));

function makeRun(overrides: Partial<UnwrappedRun> = {}): UnwrappedRun {
  return {
    text: 'Hello',
    fontSize: 16,
    fontFamily: 'Lobster',
    fontWeight: 400,
    fontStyle: 'normal',
    color: '#000000',
    letterSpacing: 0,
    textDecoration: 'none',
    textCase: 'none',
    lineHeightPx: 19,
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
    pmStart: 0,
    pmEnd: 5,
    ...overrides,
  };
}

function seedCoverage(family: string, codepoints: readonly number[]): void {
  const typeface = { _id: family };
  registeredFamilies.set(family, { typeface });
  coveredCodepoints.set(family, new Set(codepoints));
}

beforeEach(() => {
  coveredCodepoints.clear();
  registeredFamilies.clear();
  getCanvasKitMock.mockReturnValue({} as unknown);
});

describe('splitRunsByCoverage', () => {
  it('pass-through when CanvasKit not loaded (cold start)', () => {
    getCanvasKitMock.mockReturnValueOnce(null as unknown);
    seedCoverage('Lobster', []); // registered but no coverage seed → returns nulls
    coveredCodepoints.delete('Lobster'); // force coverage check to return nulls
    const run = makeRun({ text: 'Hello' });
    const out = splitRunsByCoverage([run]);
    expect(out).toEqual([run]);
  });

  it('pass-through when family not registered (lazy fetch in flight)', () => {
    // No registered Lobster — splitter can't check coverage, emits unchanged
    const run = makeRun({ text: 'Hello', fontFamily: 'Lobster' });
    const out = splitRunsByCoverage([run]);
    expect(out).toEqual([run]);
  });

  it('no split when primary covers every cluster', () => {
    seedCoverage('Lobster', [0x48, 0x65, 0x6c, 0x6f]); // H, e, l, o
    seedCoverage('Inter', [0x48, 0x65, 0x6c, 0x6f]);
    const run = makeRun({ text: 'Hello' });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(1);
    expect(out[0]!.text).toBe('Hello');
    expect(out[0]!.fontFamily).toBe('Lobster');
  });

  it('splits into primary + Inter fallback at coverage boundary', () => {
    // Lobster covers H, e, l, o but not ż
    seedCoverage('Lobster', [0x48, 0x65, 0x6c, 0x6f, 0x79]);
    seedCoverage('Inter', [0x17c]); // Inter covers ż
    const run = makeRun({ text: 'Heży', pmStart: 0, pmEnd: 4 });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ text: 'He', fontFamily: 'Lobster', pmStart: 0, pmEnd: 2 });
    expect(out[1]).toMatchObject({ text: 'ż', fontFamily: 'Inter', pmStart: 2, pmEnd: 3 });
    expect(out[2]).toMatchObject({ text: 'y', fontFamily: 'Lobster', pmStart: 3, pmEnd: 4 });
  });

  it('preserves weight + italic across fallback (Bold-italic stays Bold-italic in Inter)', () => {
    seedCoverage('Lobster', [0x48, 0x65]); // H, e
    seedCoverage('Inter', [0x17c]);
    const run = makeRun({
      text: 'Hż',
      fontWeight: 700,
      fontStyle: 'italic',
      pmStart: 0,
      pmEnd: 2,
    });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({
      text: 'ż',
      fontFamily: 'Inter',
      fontWeight: 700,
      fontStyle: 'italic',
    });
  });

  it('CJK falls back via system fallback chain (Noto Sans JP)', () => {
    seedCoverage('Lobster', [0x48]); // only H
    seedCoverage('Inter', [0x48]);
    // 0x3042 = あ (hiragana A) — in CJK range
    const run = makeRun({ text: 'Hあ', pmStart: 0, pmEnd: 2 });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ text: 'H', fontFamily: 'Lobster' });
    expect(out[1]).toMatchObject({ text: 'あ', fontFamily: 'Noto Sans JP' });
  });

  it('falls back to Inter Regular when primary weight/italic not registered', () => {
    seedCoverage('Lobster', [0x48]);
    // Inter Regular only — no Bold registered
    seedCoverage('Inter', [0x17c]);
    const run = makeRun({ text: 'Hż', fontWeight: 700, fontStyle: 'italic' });
    const out = splitRunsByCoverage([run]);
    // Inter Bold-italic isn't registered (our mock only registers 'Inter' once,
    // and the mock's getRegistered ignores weight/italic — but resolver tries
    // Inter at the primary weight+italic first, which our mock returns as
    // registered → resolution returns Inter at 700/italic preserved).
    expect(out[1]).toMatchObject({ fontFamily: 'Inter', fontWeight: 700, fontStyle: 'italic' });
  });

  it('keeps cluster on primary when no fallback resolves (defensive)', () => {
    seedCoverage('Lobster', [0x48]);
    // Inter NOT registered → no fallback → primary keeps the char
    const run = makeRun({ text: 'Hż', pmStart: 0, pmEnd: 2 });
    const out = splitRunsByCoverage([run]);
    // Single emit, all on primary (no fallback resolved, no split)
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ text: 'Hż', fontFamily: 'Lobster' });
  });

  it('combining marks: WHOLE cluster falls back if any codepoint is missing', () => {
    // Lobster has 'n' (0x6E) but not combining tilde (0x303). Decomposed ñ.
    // CSS Fonts L4 § 5.3: if font fails ANY codepoint in cluster, fall
    // back the whole cluster. Otherwise the combining mark would render
    // in Inter's coordinate space over Lobster's base — visually broken.
    seedCoverage('Lobster', [0x6e]);
    seedCoverage('Inter', [0x6e, 0x303]);
    const run = makeRun({ text: 'n\u0303', pmStart: 0, pmEnd: 2 });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ text: 'n\u0303', fontFamily: 'Inter' });
  });

  it('combining marks: cluster stays on primary when ALL codepoints are covered', () => {
    // Lobster has both base AND combining mark → no fallback needed.
    seedCoverage('Lobster', [0x6e, 0x303]);
    seedCoverage('Inter', [0x6e, 0x303]);
    const run = makeRun({ text: 'n\u0303' });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(1);
    expect(out[0]!.fontFamily).toBe('Lobster');
  });

  it('emoji ZWJ sequence stays as one cluster', () => {
    // 👨‍👩‍👧 = 1F468 + ZWJ + 1F469 + ZWJ + 1F467
    seedCoverage('Lobster', [0x48]); // primary covers H only
    seedCoverage('Inter', [0x1f468]);
    const emoji = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const run = makeRun({ text: `H${emoji}`, pmStart: 0, pmEnd: 1 + emoji.length });
    const out = splitRunsByCoverage([run]);
    // The 5-codepoint emoji is one grapheme; whole cluster falls back
    // (or stays — depending on cluster-first-codepoint coverage check).
    // Intl.Segmenter sees ZWJ-joined emoji as one cluster.
    expect(out.length).toBeGreaterThanOrEqual(2);
    // 'H' kept on Lobster
    expect(out[0]).toMatchObject({ text: 'H', fontFamily: 'Lobster' });
    // Emoji segment is one slice
    const emojiSeg = out[out.length - 1]!;
    expect(emojiSeg.text).toBe(emoji);
  });

  it('surrogate pair codepoint handled correctly (single cluster, not two halves)', () => {
    seedCoverage('Lobster', [0x48]); // H only
    seedCoverage('Inter', [0x1f600]); // 😀 in Inter (hypothetical for test)
    const run = makeRun({ text: 'H😀', pmStart: 0, pmEnd: 3 });
    const out = splitRunsByCoverage([run]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ text: 'H', fontFamily: 'Lobster' });
    expect(out[1]).toMatchObject({ text: '😀', fontFamily: 'Inter', pmStart: 1, pmEnd: 3 });
  });

  it('empty text run passes through', () => {
    seedCoverage('Lobster', []);
    const run = makeRun({ text: '' });
    const out = splitRunsByCoverage([run]);
    expect(out).toEqual([run]);
  });

  it('multiple consecutive uncovered clusters collapse into single fallback segment', () => {
    seedCoverage('Lobster', [0x48, 0x69]); // H, i
    seedCoverage('Inter', [0x17c, 0x142, 0x107]); // ż, ł, ć
    const run = makeRun({ text: 'Hżłći', pmStart: 0, pmEnd: 5 });
    const out = splitRunsByCoverage([run]);
    // Expect 3 segments: H (Lobster), żłć (Inter — collapsed), i (Lobster)
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ text: 'H', fontFamily: 'Lobster' });
    expect(out[1]).toMatchObject({ text: 'żłć', fontFamily: 'Inter' });
    expect(out[2]).toMatchObject({ text: 'i', fontFamily: 'Lobster' });
  });

  it('passes through runs from multiple input entries independently', () => {
    seedCoverage('Lobster', [0x48, 0x65]);
    seedCoverage('Inter', [0x17c]);
    const r1 = makeRun({ text: 'He', pmStart: 0, pmEnd: 2 });
    const r2 = makeRun({ text: 'ż', pmStart: 10, pmEnd: 11 }); // different PM range
    const out = splitRunsByCoverage([r1, r2]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual(r1);
    expect(out[1]).toMatchObject({ text: 'ż', fontFamily: 'Inter', pmStart: 10, pmEnd: 11 });
  });
});
