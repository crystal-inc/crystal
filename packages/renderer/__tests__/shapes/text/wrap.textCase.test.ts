import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { graphemeBoundaries } from '../../../src/shapes/text/graphemeBoundaries';
import {
  getMeasureContext,
  measureRunWidth,
} from '../../../src/shapes/text/measure';
import { buildCanvasFontString } from '../../../src/shapes/text/fontString';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromSpec,
  makeFragmentWithTextCaseMark,
} from './_fixtures';

describe('wrap.ts textCase source/transformed split', () => {
  it('preserves source offsets for unmodified text and one-to-one uppercase', () => {
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('hello', 'none'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.sourceText).toBe(run.text);
    expect(run.sourceText).toBe('hello');
    expect(run.graphemeToCodeUnit).toEqual([0, 1, 2, 3, 4]);
    expect(run.graphemeToSourceCodeUnit).toEqual(run.graphemeToCodeUnit);
    expect(run.glyphAdvances).toHaveLength(5);
    for (let i = 1; i < run.glyphAdvances.length; i++) {
      expect(run.glyphAdvances[i]!).toBeGreaterThan(run.glyphAdvances[i - 1]!);
    }
    expect(run.glyphAdvances.at(-1)).toBeCloseTo(run.inlineSize, 0);

    const uppercaseLayout = layoutTextDoc(
      makeFragmentWithTextCaseMark('Hi', 'upper'),
      NO_WRAP_OPTS,
    );
    const upper = uppercaseLayout.lines[0]!.runs[0]!;
    expect(upper.sourceText).toBe('Hi');
    expect(upper.text).toBe('HI');
    expect(upper.graphemeToCodeUnit).toEqual([0, 1]);
    expect(upper.graphemeToSourceCodeUnit).toEqual([0, 1]);
    expect(upper.glyphAdvances.at(-1)).toBeCloseTo(upper.inlineSize, 0);
  });

  it('keeps two uppercase graphemes from ß in one source and ProseMirror position', () => {
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('ß', 'upper'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.sourceText).toBe('ß');
    expect(run.text).toBe('SS');
    // Both transformed graphemes map back to the single source grapheme at offset 0.
    expect(run.graphemeToSourceCodeUnit).toEqual([0, 0]);
    // graphemeToCodeUnit stays based on transformed text (length 2).
    expect(run.graphemeToCodeUnit).toEqual([0, 1]);
    expect(run.pmEnd - run.pmStart).toBe(1);
  });

  // Perf-fix regression guards: `widthOf` (and `charBreak`) inside wrap.ts
  // measure already-transformed text — the prior `applyTextCase` call there
  // was redundant work since callers tokenize over `buildRunSourceMap`'s
  // transformed output. These tests pin the correctness invariant: the wrap
  // pass's per-token width math must agree with the per-grapheme advance
  // accumulation used to populate `inlineSize` / `glyphAdvances`.

  it('widthOf with long textCase=upper text: glyph advances stay self-consistent', () => {
    // 50-char transformed run — exercises the hot loop in the wrap pass with
    // many widthOf calls. After the perf fix (no per-token applyTextCase),
    // glyphAdvances and inlineSize must still agree, and the transformed
    // length must match grapheme count for the simple ASCII case.
    const lowerLayout = layoutTextDoc(
      makeFragmentFromPlainText('a'.repeat(50)),
      NO_WRAP_OPTS,
    );
    const upperLayout = layoutTextDoc(
      makeFragmentWithTextCaseMark('a'.repeat(50), 'upper'),
      NO_WRAP_OPTS,
    );
    const lowerRun = lowerLayout.lines[0]!.runs[0]!;
    const upperRun = upperLayout.lines[0]!.runs[0]!;
    expect(upperRun.text).toBe('A'.repeat(50));
    expect(upperRun.glyphAdvances.length).toBe(50);
    expect(upperRun.glyphAdvances[49]).toBeCloseTo(upperRun.inlineSize, 0);
    // Sanity: lower-case baseline is also self-consistent — both code paths
    // converge on the same width math now that widthOf trusts its input.
    expect(lowerRun.glyphAdvances[49]).toBeCloseTo(lowerRun.inlineSize, 0);
  });
});

describe('wrap.ts graphemes and width', () => {
  it('finds exact UTF-16 boundaries across combined graphemes and plain text', () => {
    const text = 'a 😀👨‍👩‍👧e\u0301🇵🇱1\uFE0F\u20E3👋🏽b';
    expect(graphemeBoundaries(text)).toEqual([0, 1, 2, 4, 12, 14, 18, 21, 25]);
    expect(graphemeBoundaries('')).toEqual([]);
    expect(graphemeBoundaries('   ')).toEqual([0, 1, 2]);
    expect(graphemeBoundaries('a'.repeat(200))).toHaveLength(200);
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
    expect(run.graphemeToCodeUnit).toEqual([0, 1, 3]);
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
