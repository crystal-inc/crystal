import { describe, it, expect } from 'vitest';
import {
  concatLayoutText,
  isLayoutFullyBaked,
  runReadyFromMissing,
  type RunReadyCheck,
} from '../../../../src/shapes/text/render/fontReadiness';
import type { LayoutResult, LayoutRun } from '../../../../src/shapes/text/types';

// Minimal LayoutRun factory — only the fields the readiness helpers read
// (text + font tuple) are meaningful; the rest are filled with inert defaults.
function run(text: string, fontFamily = 'Inter', fontWeight = 400, italic = false): LayoutRun {
  return {
    text,
    fontSize: 16,
    fontFamily,
    fontWeight,
    fontStyle: italic ? 'italic' : 'normal',
    color: '#000',
    letterSpacing: 0,
    textDecoration: 'none',
    textCase: 'none',
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
    pmStart: 0,
    pmEnd: text.length,
    inlineSize: text.length * 8,
    blockSize: 19,
    glyphAdvances: [],
    graphemeToCodeUnit: [],
    sourceText: text,
    graphemeToSourceCodeUnit: [],
    direction: 'ltr',
  };
}

function layout(...runsPerLine: LayoutRun[][]): LayoutResult {
  return {
    lines: runsPerLine.map((runs) => ({
      runs,
      baseline: 15,
      paragraphIndex: 0,
      isFirstLineOfParagraph: true,
      isLastLineOfParagraph: true,
      listPrefix: null,
      paragraphIndent: 0,
      listIndent: 0,
      textAlign: 'left',
      justifySlack: 0,
      spacingAbove: 0,
      isTruncated: false,
      pmStart: 0,
      pmEnd: 0,
      blockStart: 0,
      inlineSize: 0,
      blockSize: 19,
      direction: 'ltr',
    })),
    truncated: false,
    writingMode: 'horizontal-tb',
    inlineSize: 100,
    blockSize: 19,
  };
}

describe('concatLayoutText', () => {
  it('joins run text across lines and runs in order', () => {
    const l = layout([run('Hx'), run('Пг', 'Inter')], [run('Ξξ', 'Inter')]);
    expect(concatLayoutText(l)).toBe('HxПгΞξ');
  });

  it('is identical regardless of how a run is split across fonts (restyle invariance)', () => {
    // Same visible text, different coverage splits — the swap-hold logic keys
    // on this string to decide "pure restyle" vs "text edit", so the split
    // boundaries MUST NOT change it.
    const single = layout([run('HxПгΞξ', 'Montserrat')]);
    const split = layout([run('HxПг', 'Lobster'), run('Ξξ', 'Inter')]);
    expect(concatLayoutText(single)).toBe(concatLayoutText(split));
  });

  it('returns empty string for an empty layout', () => {
    expect(concatLayoutText(layout())).toBe('');
  });

  it('keys on sourceText (pre-textCase), so a textCase restyle leaves it unchanged', () => {
    // run() sets sourceText === text by default; here we simulate an uppercase
    // textCase by diverging them — concatLayoutText must read sourceText so the
    // hold still recognises an uppercase restyle as the same content.
    const lower = run('abc');
    const upper = { ...run('ABC'), sourceText: 'abc' };
    expect(concatLayoutText(layout([lower]))).toBe(concatLayoutText(layout([upper])));
  });
});

describe('runReadyFromMissing', () => {
  it('is ready when nothing is missing from the atlas', () => {
    expect(runReadyFromMissing([], () => true)).toBe(true);
  });

  it('is NOT ready when a missing codepoint is bakeable (bake still in flight)', () => {
    expect(runReadyFromMissing([0x41], () => true)).toBe(false);
  });

  it('IS ready when every missing codepoint is unbakeable (would never land) — freeze fix', () => {
    // The whole point of BUG B's CRITICAL fix: a missing codepoint no font can
    // produce must NOT gate the swap, else the hold freezes forever.
    expect(runReadyFromMissing([0x41, 0x42], () => false)).toBe(true);
  });

  it('is NOT ready when ANY missing codepoint is bakeable, even if others are not', () => {
    const bakeable = new Set([0x42]);
    expect(runReadyFromMissing([0x41, 0x42], (cp) => bakeable.has(cp))).toBe(false);
  });
});

describe('isLayoutFullyBaked', () => {
  // A ready-check that treats a fixed set of (family) as ready and everything
  // else as not-ready, ignoring per-codepoint detail (sufficient for the
  // layout-walk logic under test).
  const readyFamilies = (...families: string[]): RunReadyCheck => {
    const set = new Set(families);
    return (family) => set.has(family);
  };

  it('returns true when every run resolves to a ready font', () => {
    const l = layout([run('Hx', 'Lobster')], [run('Ξξ', 'Inter')]);
    expect(isLayoutFullyBaked(l, readyFamilies('Lobster', 'Inter'))).toBe(true);
  });

  it('returns false when any run resolves to a not-yet-ready font', () => {
    // Lobster's Cyrillic atlas still baking → the Lobster run is not ready.
    const l = layout([run('HxПг', 'Lobster'), run('Ξξ', 'Inter')]);
    expect(isLayoutFullyBaked(l, readyFamilies('Inter'))).toBe(false);
  });

  it('ignores empty runs (no glyphs to bake)', () => {
    const l = layout([run('', 'NotBaked'), run('Hi', 'Inter')]);
    expect(isLayoutFullyBaked(l, readyFamilies('Inter'))).toBe(true);
  });

  it('passes italic state through to the ready-check', () => {
    const seen: Array<{ family: string; italic: boolean }> = [];
    const check: RunReadyCheck = (family, _weight, italic) => {
      seen.push({ family, italic });
      return true;
    };
    isLayoutFullyBaked(layout([run('Hi', 'Inter', 400, true)]), check);
    expect(seen).toEqual([{ family: 'Inter', italic: true }]);
  });

  it('returns true for an empty layout (nothing to bake)', () => {
    expect(isLayoutFullyBaked(layout(), readyFamilies())).toBe(true);
  });
});
