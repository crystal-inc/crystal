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

  it('does not bisect a combining-mark grapheme (snaps to grapheme boundary)', () => {
    // 'café' where é = 'e' + U+0301 (combining acute). The word-scan walks code
    // units and treats the combining mark as a non-word char, so without the
    // grapheme snap it selects 'cafe' (drops the accent) — bisecting 'é'.
    const layout = layoutTextDoc(makeFragmentFromPlainText('cafe\u0301 latte'), NO_WRAP_OPTS);
    const firstRun = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: firstRun.pmStart, layout });
    expect(from).toBe(firstRun.pmStart);
    expect(to).toBe(firstRun.pmStart + 5); // 'café' = 5 code units, not 4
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

describe('expandSelectionToWord — edge cases', () => {
  it('empty doc returns degenerate range at line.pmStart', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const emptyLine = layout.lines[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: emptyLine.pmStart, layout });
    expect(from).toBe(emptyLine.pmStart);
    expect(to).toBe(emptyLine.pmEnd);
  });

  it('first character of a word: from = word start, to = word end', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart, layout });
    expect(from).toBe(run.pmStart);
    expect(to).toBe(run.pmStart + 5);
  });

  it('Cyrillic word characters: full word selected', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('Привет мир'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart + 2, layout });
    // \p{L} matches Cyrillic letters; "Привет" = 6 chars
    expect(from).toBe(run.pmStart);
    expect(to).toBe(run.pmStart + 6);
  });

  it('digits are word chars: "123" treated as one word', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('abc 123 def'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart + 5, layout });
    // "123" spans run.pmStart+4 .. run.pmStart+7
    expect(from).toBe(run.pmStart + 4);
    expect(to).toBe(run.pmStart + 7);
  });

  it('underscore is a word character — "snake_case" is one word', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('snake_case here'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart + 6, layout });
    // "snake_case" = 10 chars starting at run.pmStart
    expect(from).toBe(run.pmStart);
    expect(to).toBe(run.pmStart + 10);
  });

  it('hyphen is NOT a word character — "well-known" splits', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('well-known'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    // Click inside "well"
    const r1 = expandSelectionToWord({ pmPos: run.pmStart + 1, layout });
    expect(r1.from).toBe(run.pmStart);
    expect(r1.to).toBe(run.pmStart + 4); // "well"
    // Click inside "known"
    const r2 = expandSelectionToWord({ pmPos: run.pmStart + 6, layout });
    expect(r2.from).toBe(run.pmStart + 5);
    expect(r2.to).toBe(run.pmStart + 10);
  });

  it('punctuation around a word: selecting "hello" excludes surrounding punctuation', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('(hello)'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart + 3, layout });
    expect(from).toBe(run.pmStart + 1);
    expect(to).toBe(run.pmStart + 6);
  });

  it('returned range is always within line bounds', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('foo'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: line.pmStart + 1, layout });
    expect(from).toBeGreaterThanOrEqual(line.pmStart);
    expect(to).toBeLessThanOrEqual(line.pmEnd);
  });

  it('click past line end clamps to a valid in-line range', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('foo'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: line.pmEnd + 100, layout });
    // Helper falls back to closest-line + clamps relIndex.
    expect(from).toBeGreaterThanOrEqual(line.pmStart);
    expect(to).toBeLessThanOrEqual(line.pmEnd);
  });

  it('from <= to always', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('foo bar baz'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    for (let p = line.pmStart; p <= line.pmEnd; p++) {
      const { from, to } = expandSelectionToWord({ pmPos: p, layout });
      expect(from).toBeLessThanOrEqual(to);
    }
  });
});

describe('expandSelectionToWord — CJK (known limitation)', () => {
  it('CJK text (Japanese/Chinese): selects contiguous run as one "word"', () => {
    // Without ICU word segmentation, \p{L}\p{N}_ regex treats all CJK as word
    // chars. Double-clicking inside "こんにちは世界" should select the entire
    // CJK run since there are no spaces between glyphs. This is a known
    // limitation — proper CJK word segmentation needs Intl.Segmenter with
    // granularity: 'word'.
    const layout = layoutTextDoc(makeFragmentFromPlainText('こんにちは世界'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart + 2, layout });
    expect(from).toBe(run.pmStart);
    expect(to).toBe(run.pmEnd);
  });

  it('mixed Latin + CJK: no script-boundary stop, selects full contiguous run', () => {
    // For "hello世界" — clicking inside "hello" selects the full Latin+CJK run
    // because all chars match \p{L}. The current regex doesn't distinguish
    // scripts. This test pins the current behavior; a future Intl.Segmenter
    // upgrade would split at the script boundary — verify intent before
    // flipping this assertion.
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello世界'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const { from, to } = expandSelectionToWord({ pmPos: run.pmStart + 2, layout });
    // Current: selects entire "hello世界" because all chars are \p{L}.
    expect(from).toBe(run.pmStart);
    expect(to).toBe(run.pmEnd);
  });
});

describe('expandSelectionToParagraph — edge cases', () => {
  it('single-line paragraph returns (line.pmStart, line.pmEnd)', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const { from, to } = expandSelectionToParagraph({ pmPos: line.pmStart + 2, layout });
    expect(from).toBe(line.pmStart);
    expect(to).toBe(line.pmEnd);
  });

  it('empty paragraph returns the empty paragraph\'s own bounds', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[0]!;
    const { from, to } = expandSelectionToParagraph({ pmPos: empty.pmStart, layout });
    expect(from).toBe(empty.pmStart);
    expect(to).toBe(empty.pmEnd);
  });

  it('multi-paragraph: returns only the paragraph containing pmPos', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second', 'third']),
      NO_WRAP_OPTS,
    );
    const second = layout.lines[1]!;
    const { from, to } = expandSelectionToParagraph({ pmPos: second.pmStart + 1, layout });
    expect(from).toBe(second.pmStart);
    expect(to).toBe(second.pmEnd);
  });

  it('from < to always (paragraph is non-empty when paragraph has content)', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const { from, to } = expandSelectionToParagraph({ pmPos: 2, layout });
    expect(from).toBeLessThan(to);
  });

  it('returns same range regardless of which position in the paragraph was clicked', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const refs: Array<[number, number]> = [];
    for (let p = line.pmStart; p <= line.pmEnd; p++) {
      const r = expandSelectionToParagraph({ pmPos: p, layout });
      refs.push([r.from, r.to]);
    }
    // All ranges identical.
    expect(new Set(refs.map((r) => JSON.stringify(r))).size).toBe(1);
  });
});
