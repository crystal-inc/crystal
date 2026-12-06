import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromParagraphs, NO_WRAP_OPTS } from './_fixtures';

const LONG = 'The quick brown fox jumps over the lazy dog';
const DEFAULT_LINE_HEIGHT = 16 * 1.2;

describe('layoutTextDoc — autoResize modes', () => {
  it('wraps fixed and auto-height text at the box width and lets auto-height grow', () => {
    const fragment = makeFragmentFromParagraphs([LONG]);
    const fixed = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 100,
      boxHeight: 1000,
    });
    const autoHeight = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 100,
      boxHeight: 10,
    });

    expect(fixed.lines.length).toBeGreaterThan(1);
    for (const line of fixed.lines) {
      expect(line.inlineSize).toBeLessThanOrEqual(100 + 0.001);
    }
    expect(autoHeight.lines.length).toBeGreaterThan(1);
    expect(autoHeight.blockSize).toBeGreaterThan(20);
  });

  it('keeps fixed text intact without truncation and when ending truncation fits exactly', () => {
    const fragment = makeFragmentFromParagraphs(['A', 'B', 'C']);
    const fixed = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
    } as const;
    const overflow = layoutTextDoc(fragment, { ...fixed, boxHeight: 20 });
    const exact = layoutTextDoc(fragment, {
      ...fixed,
      boxHeight: DEFAULT_LINE_HEIGHT * 3,
      textTruncation: 'ending',
    });

    expect(overflow.lines).toHaveLength(3);
    expect(overflow.truncated).toBe(false);
    expect(exact.lines).toHaveLength(3);
    expect(exact.truncated).toBe(false);
  });

  it('grows width without wrapping and limits auto-width to the first paragraph', () => {
    const fragment = makeFragmentFromParagraphs([LONG, 'B', 'C']);
    const autoWidth = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-width',
      boxWidth: 10,
    });
    const autoBoth = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-both',
      boxWidth: 10,
    });

    expect(autoWidth.lines).toHaveLength(1);
    expect(autoWidth.lines[0]!.runs[0]!.text).toBe(LONG);
    expect(autoBoth.lines.map((line) => line.runs[0]!.text)).toEqual([
      LONG,
      'B',
      'C',
    ]);
  });

  it('keeps an empty caret line in every mode and reserves its height before following content', () => {
    const empty = makeFragmentFromParagraphs(['']);
    for (const autoResize of [
      'fixed',
      'auto-height',
      'auto-width',
      'auto-both',
    ] as const) {
      const layout = layoutTextDoc(empty, {
        ...NO_WRAP_OPTS,
        autoResize,
        boxWidth: 200,
        boxHeight: autoResize === 'fixed' ? 200 : 0,
      });
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs).toHaveLength(0);
      expect(layout.lines[0]!.blockSize).toBeCloseTo(DEFAULT_LINE_HEIGHT, 3);
    }

    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'B']),
      NO_WRAP_OPTS,
    );
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0]!.runs).toHaveLength(0);
    expect(layout.lines[1]!.runs[0]!.text).toBe('B');
    expect(layout.lines[1]!.blockStart).toBeGreaterThanOrEqual(
      layout.lines[0]!.blockSize,
    );
  });
});
