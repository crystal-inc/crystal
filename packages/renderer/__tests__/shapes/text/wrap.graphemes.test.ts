import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromPlainText, NO_WRAP_OPTS } from './_fixtures';

describe('wrap.ts graphemeToCodeUnit', () => {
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
});
