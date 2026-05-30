import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const ELLIPSIS = '\u2026';

describe('layoutTextDoc — truncation', () => {
  it('textTruncation=none never slices regardless of maxLines', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'one' }] },
      { type: 'paragraph', runs: [{ text: 'two' }] },
      { type: 'paragraph', runs: [{ text: 'three' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 1000,
      textTruncation: 'none',
      maxLines: 1,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(3);
    expect(layout.truncated).toBe(false);
  });

  it('textTruncation=ending + maxLines=2 slices to 2 visible lines', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'one' }] },
      { type: 'paragraph', runs: [{ text: 'two' }] },
      { type: 'paragraph', runs: [{ text: 'three' }] },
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
  });

  it('appends ellipsis to last visible line', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'one' }] },
      { type: 'paragraph', runs: [{ text: 'two' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 1000,
      textTruncation: 'ending',
      maxLines: 1,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
    const tail = layout.lines[0]!.runs.map((r) => r.text).join('');
    expect(tail.endsWith(ELLIPSIS)).toBe(true);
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
    expect(layout.lines[0]!.inlineSize).toBeLessThanOrEqual(opts.boxWidth + 0.01);
  });

  it('fit-truncates in fixed mode when content overflows boxHeight', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'one' }] },
      { type: 'paragraph', runs: [{ text: 'two' }] },
      { type: 'paragraph', runs: [{ text: 'three' }] },
      { type: 'paragraph', runs: [{ text: 'four' }] },
    ]);
    // Each line is ~19.2px tall (16*1.2). boxHeight=40 fits 2 lines.
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 40,
      textTruncation: 'ending',
      maxLines: null,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines.length).toBeLessThanOrEqual(2);
    expect(layout.truncated).toBe(true);
  });

  it('combines maxLines AND fit-truncation in fixed mode (uses the smaller cap)', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'one' }] },
      { type: 'paragraph', runs: [{ text: 'two' }] },
      { type: 'paragraph', runs: [{ text: 'three' }] },
      { type: 'paragraph', runs: [{ text: 'four' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 200, // enough for many lines
      textTruncation: 'ending',
      maxLines: 1, // but maxLines clamps to 1
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
  });

  it('does not truncate when content fits', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'single' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 100,
      textTruncation: 'ending',
      maxLines: 5,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
    expect(layout.truncated).toBe(false);
    const text = layout.lines[0]!.runs.map((r) => r.text).join('');
    expect(text).toBe('single');
    expect(text.includes(ELLIPSIS)).toBe(false);
  });

  it('truncation tightens pmEnd to the surviving text — ellipsis is visual-only', () => {
    // Regression: ellipsizeLine used to mutate `text` without touching
    // `pmEnd`, leaving truncated runs claiming PM positions for characters
    // that no longer existed. caretPosition / selectionRects then mapped
    // PM positions onto wrong glyph offsets — clicking near the ellipsis
    // placed the caret at stale original document positions instead of
    // at the truncated-text boundary.
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'hello world this is a long line that overflows' }] },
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
  });
});
