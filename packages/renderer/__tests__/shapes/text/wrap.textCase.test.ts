import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { NO_WRAP_OPTS, makeFragmentWithTextCaseMark } from './_fixtures';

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
});
