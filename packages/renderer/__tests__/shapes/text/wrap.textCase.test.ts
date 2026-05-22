import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { NO_WRAP_OPTS, makeFragmentFromPlainText, makeFragmentWithTextCaseMark } from './_fixtures';

describe('wrap.ts textCase source/transformed split', () => {
  it('sourceText equals text when textCase is none', () => {
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('hello', 'none'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.sourceText).toBe(run.text);
    expect(run.sourceText).toBe('hello');
    expect(run.graphemeToSourceCodeUnit).toEqual(run.graphemeToCodeUnit);
  });

  it('mixed case textCase=upper has parallel maps for 1:1 transforms', () => {
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('Hi', 'upper'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.sourceText).toBe('Hi');
    expect(run.text).toBe('HI');
    expect(run.graphemeToCodeUnit).toEqual([0, 1]);
    expect(run.graphemeToSourceCodeUnit).toEqual([0, 1]);
  });

  it('"ß" upper-cased: source 1 grapheme → transformed 2 graphemes mapping to source 0', () => {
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
  });

  it('textCase upper on "ß": run.pmEnd === source.pmStart + 1, NOT + 2 (one source char)', () => {
    // 'ß' is one source char (pmStart..pmStart+1). textCase=upper transforms
    // to "SS" (two transformed chars). Without the source-map-derived pmEnd
    // fix, pmEnd would be source.pmStart + 2 — overshooting the actual
    // ProseMirror range and confusing hit-testing.
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('ß', 'upper'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.text).toBe('SS');
    expect(run.sourceText).toBe('ß');
    // The bug: pmEnd === pmStart + 2 (overshoot). The fix: pmEnd === pmStart + 1.
    expect(run.pmEnd - run.pmStart).toBe(1);
  });

  // Perf-fix regression guards: `widthOf` (and `charBreak`) inside wrap.ts
  // measure already-transformed text — the prior `applyTextCase` call there
  // was redundant work since callers tokenize over `buildRunSourceMap`'s
  // transformed output. These tests pin the correctness invariant: the wrap
  // pass's per-token width math must agree with the per-grapheme advance
  // accumulation used to populate `inlineSize` / `glyphAdvances`.

  it('widthOf perf fix: textCase=upper measurement consistent with final inlineSize', () => {
    // For "abc" with textCase='upper', the layout pass measures "ABC" via
    // widthOf. The final run.inlineSize must match the cumulative
    // glyphAdvances — if widthOf had been double-transforming the text the
    // measured width would diverge from the per-grapheme accumulation.
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('abc', 'upper'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    expect(run.text).toBe('ABC');
    expect(run.glyphAdvances[run.glyphAdvances.length - 1]).toBeCloseTo(
      run.inlineSize,
      0,
    );
  });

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
