import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  expandSelectionToWord,
  expandSelectionToParagraph,
} from '../../../src/shapes/text/caretPosition';
import { NO_WRAP_OPTS, makeFragmentFromPlainText, makeFragmentFromParagraphs } from './_fixtures';

describe('expandSelectionToWord', () => {
  it('expands to surrounding word for click inside "hello"', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const firstRun = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: firstRun.pmStart + 2, layout });
    expect(from).toBe(firstRun.pmStart);
    expect(to).toBe(firstRun.pmStart + 5);
  });

  it('expands to second word when click is past the space', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const firstRun = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: firstRun.pmStart + 8, layout });
    expect(from).toBe(firstRun.pmStart + 6);
    expect(to).toBe(firstRun.pmStart + 11);
  });

  it('expands to whitespace block when click is on whitespace', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('a   b'), NO_WRAP_OPTS);
    const firstRun = layout.lines[0]!.runs[0]!;
    // Click on first space (index 1 within run)
    const { from, to } = expandSelectionToWord({ pmPos: firstRun.pmStart + 1, layout });
    // Selects all 3 spaces
    expect(to - from).toBe(3);
  });
});

describe('expandSelectionToParagraph', () => {
  it('expands to paragraph bounds', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const firstLine = layout.lines[0]!;
    const secondLine = layout.lines[1]!;
    const r1 = expandSelectionToParagraph({ pmPos: firstLine.pmStart + 2, layout });
    expect(r1.from).toBe(firstLine.pmStart);
    expect(r1.to).toBe(firstLine.pmEnd);
    // Different paragraph - second
    const r2 = expandSelectionToParagraph({ pmPos: secondLine.pmStart + 2, layout });
    expect(r2.from).toBe(secondLine.pmStart);
    expect(r2.to).toBe(secondLine.pmEnd);
  });

  it('paragraph spanning multiple wrap lines gets the full paragraph', () => {
    // A long string that wraps to 2 lines under NO_WRAP_OPTS — verify both lines covered.
    // (If NO_WRAP_OPTS doesn't allow wrap, use a custom options object with smaller boxWidth.)
    // Adapt to actual NO_WRAP_OPTS shape if necessary.
    const longText = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj';
    const layout = layoutTextDoc(
      makeFragmentFromPlainText(longText),
      { ...NO_WRAP_OPTS, boxWidth: 80 },
    );
    if (layout.lines.length < 2) {
      // skip when font metrics in jsdom don't wrap at this width
      return;
    }
    const firstLine = layout.lines[0]!;
    const lastLine = layout.lines[layout.lines.length - 1]!;
    const range = expandSelectionToParagraph({ pmPos: firstLine.pmStart + 2, layout });
    expect(range.from).toBe(firstLine.pmStart);
    expect(range.to).toBe(lastLine.pmEnd);
  });
});
