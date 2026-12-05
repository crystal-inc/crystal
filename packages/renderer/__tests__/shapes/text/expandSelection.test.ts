import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  expandSelectionToWord,
  expandSelectionToParagraph,
} from '../../../src/shapes/text/caretPosition';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromParagraphs,
} from './_fixtures';

describe('word and paragraph selection', () => {
  it('selects either adjacent word and clamps beyond the text', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello world'),
      NO_WRAP_OPTS,
    );
    const line = layout.lines[0]!;
    const start = line.pmStart;
    expect(expandSelectionToWord({ pmPos: start + 8, layout })).toEqual({
      from: start + 6,
      to: start + 11,
    });
    expect(expandSelectionToWord({ pmPos: start, layout })).toEqual({
      from: start,
      to: start + 5,
    });
    const beyond = expandSelectionToWord({ pmPos: line.pmEnd + 100, layout });
    expect(beyond.from).toBeGreaterThanOrEqual(start);
    expect(beyond.to).toBeLessThanOrEqual(line.pmEnd);
    for (let pmPos = start; pmPos <= line.pmEnd; pmPos++) {
      const { from, to } = expandSelectionToWord({ pmPos, layout });
      expect(from).toBeLessThanOrEqual(to);
    }
  });

  it('uses the editor word boundary rules across punctuation, spacing and scripts', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs([
        'well-known',
        '(hello)',
        'a   b',
        'abc 123 def',
        'snake_case here',
        'Привет мир',
        'こんにちは世界',
        'hello世界',
        'cafe\u0301 latte',
      ]),
      NO_WRAP_OPTS,
    );
    const ranges = [
      [0, 1, 0, 4],
      [0, 6, 5, 10], // A hyphen separates words.
      [1, 3, 1, 6],
      [2, 1, 1, 4], // Punctuation is excluded; spaces form a block.
      [3, 5, 4, 7],
      [4, 6, 0, 10], // Digits and underscores count as word characters.
      [5, 2, 0, 6],
      [6, 2, 0, 7],
      [7, 2, 0, 7], // Contiguous letters stay together across scripts.
      [8, 0, 0, 5], // The combining accent stays within the source grapheme.
    ] as const;
    for (const [index, clicked, from, to] of ranges) {
      const start = layout.lines[index]!.pmStart;
      expect(expandSelectionToWord({ pmPos: start + clicked, layout })).toEqual(
        { from: start + from, to: start + to },
      );
    }
  });

  it('expands within the clicked paragraph independently of the position', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second', 'third']),
      NO_WRAP_OPTS,
    );
    const first = layout.lines[0]!;
    const second = layout.lines[1]!;
    for (let pmPos = first.pmStart; pmPos <= first.pmEnd; pmPos++) {
      expect(expandSelectionToParagraph({ pmPos, layout })).toEqual({
        from: first.pmStart,
        to: first.pmEnd,
      });
    }
    expect(
      expandSelectionToParagraph({ pmPos: second.pmStart + 2, layout }),
    ).toEqual({ from: second.pmStart, to: second.pmEnd });
  });

  it('selects every real wrap line belonging to the paragraph', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText(
        'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj',
      ),
      {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 80,
      },
    );
    expect(layout.lines.length).toBeGreaterThan(1);
    const first = layout.lines[0]!;
    const last = layout.lines.at(-1)!;
    expect(
      expandSelectionToParagraph({ pmPos: first.pmStart + 2, layout }),
    ).toEqual({ from: first.pmStart, to: last.pmEnd });
  });

  it('empty doc returns degenerate range at line.pmStart', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const emptyLine = layout.lines[0]!;
    const { from, to } = expandSelectionToWord({
      pmPos: emptyLine.pmStart,
      layout,
    });
    expect(from).toBe(emptyLine.pmStart);
    expect(to).toBe(emptyLine.pmEnd);
  });

  it("empty paragraph returns the empty paragraph's own bounds", () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[0]!;
    const { from, to } = expandSelectionToParagraph({
      pmPos: empty.pmStart,
      layout,
    });
    expect(from).toBe(empty.pmStart);
    expect(to).toBe(empty.pmEnd);
  });
});
