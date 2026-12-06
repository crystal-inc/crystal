import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { graphemeBoundaries } from '../../../src/shapes/text/graphemeBoundaries';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const ELLIPSIS = '\u2026';

function paragraphs(...texts: string[]) {
  return makeFragmentFromSpec(
    texts.map((text) => ({ type: 'paragraph' as const, runs: [{ text }] })),
  );
}

describe('layoutTextDoc — truncation', () => {
  it('ignores the line cap when truncation is off and ellipsizes the last visible paragraph when on', () => {
    const fragment = makeFragmentFromSpec(
      ['one', 'two', 'three'].map((text) => ({
        type: 'paragraph',
        attrs: { textAlign: 'justify' },
        runs: [{ text }],
      })),
    );
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 1000,
      textTruncation: 'ending',
      maxLines: 2,
    };
    const disabled = layoutTextDoc(fragment, {
      ...opts,
      textTruncation: 'none',
      maxLines: 1,
    });
    expect(disabled.lines).toHaveLength(3);
    expect(disabled.truncated).toBe(false);

    const limited = layoutTextDoc(fragment, opts);
    expect(limited.lines).toHaveLength(2);
    expect(limited.truncated).toBe(true);
    expect(limited.lines[0]!.runs.map((run) => run.text).join('')).toBe('one');
    expect(limited.lines[1]!.runs.map((run) => run.text).join('')).toBe(
      `two${ELLIPSIS}`,
    );

    expect(limited.lines[1]!.textAlign).toBe('justify');
    expect(limited.lines[1]!.justifySlack).toBe(0);

    const clamped = layoutTextDoc(fragment, { ...opts, maxLines: 0 });
    expect(clamped.lines).toHaveLength(1);
    expect(clamped.truncated).toBe(true);
    expect(clamped.lines[0]!.runs.map((run) => run.text).join('')).toBe(
      `one${ELLIPSIS}`,
    );
  });

  it('uses the tighter fixed-height or line limit and appends the ellipsis to the visible tail', () => {
    const fragment = paragraphs('one', 'two', 'three', 'four');
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 40,
      textTruncation: 'ending',
      maxLines: null,
    };
    const fit = layoutTextDoc(fragment, opts);
    expect(fit.lines.length).toBeLessThanOrEqual(2);
    expect(fit.truncated).toBe(true);

    const heightOnly = layoutTextDoc(fragment, { ...opts, boxHeight: 25 });
    expect(heightOnly.lines).toHaveLength(1);
    expect(heightOnly.truncated).toBe(true);
    expect(heightOnly.lines[0]!.runs.map((run) => run.text).join('')).toBe(
      `one${ELLIPSIS}`,
    );

    const heightFirst = layoutTextDoc(fragment, {
      ...opts,
      boxHeight: 25,
      maxLines: 2,
    });
    expect(heightFirst.lines).toHaveLength(1);
    expect(heightFirst.truncated).toBe(true);
    expect(heightFirst.lines[0]!.runs.map((run) => run.text).join('')).toBe(
      `one${ELLIPSIS}`,
    );

    const lineLimitFirst = layoutTextDoc(fragment, {
      ...opts,
      boxHeight: 200,
      maxLines: 1,
    });
    expect(lineLimitFirst.lines).toHaveLength(1);
    expect(lineLimitFirst.truncated).toBe(true);
    expect(lineLimitFirst.lines[0]!.runs.map((run) => run.text).join('')).toBe(
      `one${ELLIPSIS}`,
    );

    const centered = layoutTextDoc(fragment, {
      ...opts,
      boxHeight: 500,
      maxLines: 2,
      verticalAlign: 'middle',
    });
    expect(centered.lines).toHaveLength(2);
    expect(centered.truncated).toBe(true);
    const [first, last] = centered.lines;
    const contentHeight =
      last!.blockStart - first!.blockStart + last!.blockSize;
    expect(first!.blockStart).toBeCloseTo((500 - contentHeight) / 2, 3);
  });

  it('leaves fitting content alone with an absent or loose line cap', () => {
    const fragment = paragraphs('single');
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 100,
      textTruncation: 'ending',
      maxLines: null,
    };
    for (const overrides of [
      {},
      { maxLines: 5 },
      { autoResize: 'auto-height' as const, maxLines: 100 },
    ]) {
      const layout = layoutTextDoc(fragment, { ...opts, ...overrides });
      expect(layout.lines).toHaveLength(1);
      expect(layout.truncated).toBe(false);
      expect(layout.lines[0]!.runs.map((run) => run.text).join('')).toBe(
        'single',
      );
    }
  });

  it('maxLines=2 on a 3-item list: first two items shown, ellipsis on second', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'bullet_list',
        items: [
          { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Item one' }] }] },
          { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Item two' }] }] },
          {
            paragraphs: [
              { type: 'paragraph', runs: [{ text: 'Item three hidden' }] },
            ],
          },
        ],
      },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 1000,
      textTruncation: 'ending',
      maxLines: 2,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(2);
    expect(layout.truncated).toBe(true);
    const lastText = layout.lines[1]!.runs.map((r) => r.text).join('');
    expect(lastText.endsWith(ELLIPSIS)).toBe(true);
  });

  it('ellipsized line fits the box when letter-spacing is on (joining gap counted)', () => {
    // Regression: the ellipsis fit-loop measured the ellipsis without the
    // letterSpacing gap that joins it to the run tail, so it stopped one
    // grapheme too early and the rebuilt line overflowed the box by ~one
    // letterSpacing whenever tracking was non-zero.
    const LS = 8;
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'aaaaaaaaaaaaaaaaaaaaaaaa',
            marks: { letterSpacing: { unit: 'px', value: LS } },
          },
        ],
      },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 120,
      textTruncation: 'ending',
      maxLines: 1,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
    // The ellipsized line must not exceed the box width.
    expect(layout.lines[0]!.inlineSize).toBeLessThanOrEqual(
      opts.boxWidth + 0.01,
    );
  });

  it('keeps final advances and source positions aligned when ellipsizing a line', () => {
    // Regression: ellipsizeLine used to mutate `text` without touching
    // `pmEnd`, leaving truncated runs claiming PM positions for characters
    // that no longer existed. caretPosition / selectionRects then mapped
    // PM positions onto wrong glyph offsets — clicking near the ellipsis
    // placed the caret at stale original document positions instead of
    // at the truncated-text boundary.
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'hello world this is a long line that overflows' }],
      },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 60, // small box forces aggressive truncation
      boxHeight: 100,
      textTruncation: 'ending',
      maxLines: 1,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
    expect(layout.truncated).toBe(true);

    const line = layout.lines[0]!;
    expect(line.runs.length).toBeGreaterThan(0);
    const lastRun = line.runs[line.runs.length - 1]!;
    // Surviving rendered text ends in ellipsis — strip it for the PM count.
    expect(lastRun.text.endsWith(ELLIPSIS)).toBe(true);
    const pmText = lastRun.text.slice(0, -1);

    // pmEnd MUST equal pmStart + surviving-PM-char-count. Ellipsis is
    // renderer-injected and does NOT extend the PM range.
    expect(lastRun.pmEnd).toBe(lastRun.pmStart + pmText.length);
    // Line's pmEnd mirrors the last run's pmEnd.
    expect(line.pmEnd).toBe(lastRun.pmEnd);
    expect(line.inlineSize).toBeLessThanOrEqual(opts.boxWidth + 0.001);

    const finalBoundaries = graphemeBoundaries(lastRun.text);
    expect(lastRun.graphemeToCodeUnit).toEqual(finalBoundaries);
    expect(lastRun.graphemeToSourceCodeUnit.at(-1)).toBe(pmText.length);
    expect(lastRun.glyphAdvances).toHaveLength(finalBoundaries.length);
    for (let i = 1; i < lastRun.glyphAdvances.length; i++) {
      expect(lastRun.glyphAdvances[i]!).toBeGreaterThanOrEqual(
        lastRun.glyphAdvances[i - 1]!,
      );
    }
    expect(lastRun.glyphAdvances.at(-1)).toBeCloseTo(lastRun.inlineSize, 1);

    const expanded = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'ßx', marks: { textCase: 'upper' } }],
      },
      { type: 'paragraph', runs: [{ text: 'Overflowing paragraph' }] },
    ]);
    const expandedLayout = layoutTextDoc(expanded, { ...opts, boxWidth: 1000 });
    expect(expandedLayout.truncated).toBe(true);
    expect(expandedLayout.lines).toHaveLength(1);
    const expandedRun = expandedLayout.lines[0]!.runs[0]!;
    expect(expandedRun.sourceText).toBe('ßx');
    expect(expandedRun.text).toBe(`SSX${ELLIPSIS}`);
    expect(expandedRun.graphemeToCodeUnit).toEqual([0, 1, 2, 3]);
    expect(expandedRun.graphemeToSourceCodeUnit).toEqual([0, 0, 1, 2]);
    expect(expandedRun.pmEnd - expandedRun.pmStart).toBe(2);
    expect(expandedLayout.lines[0]!.pmEnd).toBe(expandedRun.pmEnd);
  });
});
