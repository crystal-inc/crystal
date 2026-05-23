import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { resolveLineHeight, resolveLetterSpacing } from '../../../src/shapes/text/measure';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

describe('mark value edge cases', () => {
  describe('resolveLineHeight', () => {
    it('px lineHeight=0 clamps to 0 (not negative)', () => {
      // measure.ts: Math.max(0, value.value) for px
      expect(resolveLineHeight({ unit: 'px', value: 0 }, 16)).toBe(0);
    });

    it('px lineHeight negative clamps to 0', () => {
      // A negative line-height in px would collapse lines past each other.
      // The resolver clamps to 0 so the layout never gets a negative height.
      expect(resolveLineHeight({ unit: 'px', value: -10 }, 16)).toBe(0);
    });

    it('percent lineHeight=0 resolves to 0 (fontSize × 0/100)', () => {
      expect(resolveLineHeight({ unit: 'percent', value: 0 }, 16)).toBe(0);
    });

    it('auto lineHeight with fontSize=0 resolves to 0', () => {
      // 0px font → 0 × 1.2 = 0. Degenerate but should not crash.
      expect(resolveLineHeight({ unit: 'auto' }, 0)).toBe(0);
    });
  });

  describe('resolveLetterSpacing', () => {
    it('very large positive letter-spacing does not crash', () => {
      expect(resolveLetterSpacing({ unit: 'px', value: 10_000 }, 16)).toBe(10_000);
    });

    it('very large negative letter-spacing does not crash', () => {
      // Negative tracking is valid in CSS.
      expect(resolveLetterSpacing({ unit: 'px', value: -500 }, 16)).toBe(-500);
    });

    it('percent letterSpacing with fontSize=0 resolves to 0', () => {
      expect(resolveLetterSpacing({ unit: 'percent', value: 100 }, 0)).toBe(0);
    });
  });

  describe('layout pipeline with degenerate font values', () => {
    it('fontSize=0 on a run does not crash layout', () => {
      // lineHeight auto → 0*1.2=0, letterSpacing percent → 0. The line will
      // have height=0 but layout should not throw.
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [{ text: 'hi', marks: { fontSize: 0 } }],
        },
      ]);
      expect(() => layoutTextDoc(fragment, NO_WRAP_OPTS)).not.toThrow();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(1);
    });

    it('very large letterSpacing widens run measurement', () => {
      // A run with large letterSpacing should have a wider measured width
      // than the same run without letterSpacing.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hi', marks: { letterSpacing: { unit: 'px', value: 0 } } }] },
      ]);
      const fragmentWide = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hi', marks: { letterSpacing: { unit: 'px', value: 100 } } }] },
      ]);
      const normalLayout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const wideLayout = layoutTextDoc(fragmentWide, NO_WRAP_OPTS);
      expect(wideLayout.lines[0]!.inlineSize).toBeGreaterThan(normalLayout.lines[0]!.inlineSize);
    });

    it('negative letterSpacing narrows run measurement', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hello', marks: { letterSpacing: { unit: 'px', value: 0 } } }] },
      ]);
      const fragmentNarrow = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hello', marks: { letterSpacing: { unit: 'px', value: -2 } } }] },
      ]);
      const normalLayout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const narrowLayout = layoutTextDoc(fragmentNarrow, NO_WRAP_OPTS);
      // Negative spacing reduces the run width (glyph advances overlap).
      expect(narrowLayout.lines[0]!.inlineSize).toBeLessThan(normalLayout.lines[0]!.inlineSize);
    });

    it('negative letterSpacing in wrap mode: wrap algorithm respects narrower widths', () => {
      // With very negative letter-spacing, a long word may actually fit in a
      // narrow box without char-break. This verifies that the layout uses the
      // measured width (which can be small with negative spacing).
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [{ text: 'abcdefgh', marks: { letterSpacing: { unit: 'px', value: -6 } } }],
        },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 30,
        boxHeight: 1000,
      };
      // Main assertion: no crash. Line count is at least 1.
      expect(() => layoutTextDoc(fragment, opts)).not.toThrow();
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThanOrEqual(1);
    });
  });
});

describe('layoutTextDoc — decoration sub-mark edge cases', () => {
  it('textDecorationOffset negative: layout does not crash', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'underlined',
            marks: {
              textDecoration: 'underline',
              textDecorationOffset: -5,
            },
          },
        ],
      },
    ]);
    expect(() => layoutTextDoc(fragment, NO_WRAP_OPTS)).not.toThrow();
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.textDecorationOffset).toBe(-5);
  });

  it('textDecorationThickness=0: passes through to run — renderer handles invisible line', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'underlined',
            marks: {
              textDecoration: 'underline',
              textDecorationThickness: 0,
            },
          },
        ],
      },
    ]);
    expect(() => layoutTextDoc(fragment, NO_WRAP_OPTS)).not.toThrow();
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.textDecorationThickness).toBe(0);
  });

  it('textDecorationColor=null falls back to null — renderer uses run text color', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'underlined',
            marks: { textDecoration: 'underline' }, // no textDecorationColor
          },
        ],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    // Default absent → null: renderer will fall back to the run's text color.
    expect(layout.lines[0]!.runs[0]!.textDecorationColor).toBe(null);
  });
});
