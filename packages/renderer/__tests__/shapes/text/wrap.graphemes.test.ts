import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { graphemeBoundaries } from '../../../src/shapes/text/graphemeBoundaries';
import { getMeasureContext, measureRunWidth } from '../../../src/shapes/text/measure';
import { buildCanvasFontString } from '../../../src/shapes/text/fontString';
import type { LayoutOptions } from '../../../src/shapes/text/types';
import { makeFragmentFromPlainText, makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

/** True if `s` contains an unpaired UTF-16 surrogate (a split astral glyph). */
function hasLoneSurrogate(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xd800 && cp <= 0xdfff) return true;
  }
  return false;
}

describe('wrap.ts graphemeToCodeUnit', () => {
  it('finds exact UTF-16 boundaries across combined graphemes and plain text', () => {
    const text = 'a 😀👨‍👩‍👧e\u0301🇵🇱1\uFE0F\u20E3👋🏽b';
    expect(graphemeBoundaries(text)).toEqual([0, 1, 2, 4, 12, 14, 18, 21, 25]);
    expect(graphemeBoundaries('')).toEqual([]);
    expect(graphemeBoundaries('   ')).toEqual([0, 1, 2]);
    expect(graphemeBoundaries('a'.repeat(200))).toHaveLength(200);
  });

  it('populates one grapheme per ASCII char', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    expect(run.graphemeToCodeUnit).toEqual([0, 1, 2, 3, 4]);
  });

  it('treats emoji as one grapheme mapping to start of surrogate pair', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('a😀b'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    expect(run.graphemeToCodeUnit).toEqual([0, 1, 3]);
  });
});

describe('wrap.ts glyphAdvances', () => {
  it('produces monotonically increasing advances', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.glyphAdvances).toHaveLength(5);
    for (let i = 1; i < run.glyphAdvances.length; i++) {
      expect(run.glyphAdvances[i]!).toBeGreaterThan(run.glyphAdvances[i - 1]!);
    }
  });

  it('last advance equals run inlineSize', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    const last = run.glyphAdvances[run.glyphAdvances.length - 1]!;
    expect(last).toBeCloseTo(run.inlineSize, 0);
  });

  it('empty doc produces no runs or runs with empty glyphAdvances', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText(''),
      NO_WRAP_OPTS,
    );
    if (layout.lines[0]?.runs[0]) {
      expect(layout.lines[0].runs[0].glyphAdvances).toEqual([]);
    }
  });

  it('cumulative advance equals total run inlineSize (incremental measureText consistency)', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('helloWorld'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.glyphAdvances[run.glyphAdvances.length - 1]).toBeCloseTo(run.inlineSize, 0);
  });

  it('measureRunWidth letterSpacing math agrees with buildRunsFromGlyphs final advance — surrogate-pair safe', () => {
    // Bug: `measureRunWidth` (used by wrap-fit + truncation) accumulated
    // letterSpacing as `(text.length - 1) * letterSpacing` — text.length is
    // CODE UNITS. `buildRunsFromGlyphs` accumulates letterSpacing as
    // `(graphemeCount - 1) * letterSpacing` per the loop in
    // `buildRunsFromGlyphs`. For "a😀b" (3 graphemes, 4 code units) the two
    // disagree by exactly one letterSpacing gap whenever letterSpacing != 0:
    //   bug:   base + (4 - 1) * 10 = base + 30
    //   right: base + (3 - 1) * 10 = base + 20
    // After the fix both use grapheme count; measureRunWidth output must
    // match the run's final glyphAdvance from the layout pipeline.
    const LS = 10;
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'a😀b',
            marks: { letterSpacing: { unit: 'px', value: LS } },
          },
        ],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const lastAdvance = run.glyphAdvances[run.glyphAdvances.length - 1]!;

    // measureRunWidth applied to the same text+letterSpacing must produce
    // the same total as the layout pipeline's final cumulative advance.
    const ctx = getMeasureContext();
    // The caller owns ctx.font (per measureRunWidth's contract) — set it from
    // the run rather than relying on leftover font state from a prior measure.
    ctx.font = buildCanvasFontString(run);
    const measured = measureRunWidth(ctx, 'a😀b', LS);
    expect(measured).toBeCloseTo(lastAdvance, 3);
  });
});

describe('wrap.ts charBreak — grapheme-safe line breaking', () => {
  // Narrow fixed box so a long unbroken token (no spaces) is forced through
  // the char-break path. Width < one emoji's measured width so even a single
  // grapheme must be force-emitted.
  const NARROW: LayoutOptions = {
    boxWidth: 12,
    boxHeight: 1000,
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
  };

  // Regression: the old `charBreak` binary-searched raw code-unit indices, so a
  // surrogate pair could be cut in half — leaving a lone high surrogate on one
  // line and an orphan low surrogate on the next (both render as .notdef). The
  // grapheme-snapped break must keep each emoji whole and lose no code units.
  it('never splits an emoji surrogate pair across a char-break', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('😀😀😀😀'), NARROW);
    const texts = layout.lines.flatMap((l) => l.runs.map((r) => r.text));
    expect(texts.join('')).toBe('😀😀😀😀');
    for (const t of texts) expect(hasLoneSurrogate(t)).toBe(false);
  });
});
