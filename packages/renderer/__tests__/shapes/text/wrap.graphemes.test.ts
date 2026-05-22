import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { getMeasureContext, measureRunWidth } from '../../../src/shapes/text/measure';
import { makeFragmentFromPlainText, makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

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
    const measured = measureRunWidth(ctx, 'a😀b', LS);
    expect(measured).toBeCloseTo(lastAdvance, 3);
  });
});
