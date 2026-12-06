import { expect, it } from 'vitest';
import { cssToRgba, solidFill } from '@repo/paint';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  makeFragmentFromParagraphs,
  makeFragmentFromPlainText,
  makeFragmentFromSpec,
  NO_WRAP_OPTS,
} from './_fixtures';
import type { LayoutOptions, LayoutLine } from '../../../src/shapes/text/types';

const fixed = (boxWidth: number): LayoutOptions => ({
  ...NO_WRAP_OPTS,
  autoResize: 'fixed',
  boxWidth,
  boxHeight: 1000,
});
const textOf = (lines: LayoutLine[]) =>
  lines
    .flatMap((line) => line.runs)
    .map((run) => run.text)
    .join('');

it('keeps the whole word at exactly the available width and breaks it one pixel earlier', () => {
  const fragment = makeFragmentFromPlainText('hello');
  const fits = layoutTextDoc(fragment, fixed(48));
  expect(fits.lines).toHaveLength(1);
  expect(textOf(fits.lines)).toBe('hello');
  const breaks = layoutTextDoc(fragment, fixed(47));
  expect(breaks.lines.length).toBeGreaterThan(1);
  expect(textOf(breaks.lines)).toBe('hello');
});

it('breaks long words without losing glyphs or splitting a surrogate pair', () => {
  const word = 'antidisestablishmentarianism';
  const fragment = makeFragmentFromPlainText(word);
  for (const width of [50, 60]) {
    const layout = layoutTextDoc(fragment, fixed(width));
    expect(layout.lines.length).toBeGreaterThanOrEqual(3);
    expect(textOf(layout.lines)).toBe(word);
  }
  const noWrap = layoutTextDoc(fragment, { ...NO_WRAP_OPTS, boxWidth: 60 });
  expect(noWrap.lines).toHaveLength(1);
  expect(textOf(noWrap.lines)).toBe(word);

  // Width 12 forces the char-break path to emit an entire oversized grapheme.
  const emoji = layoutTextDoc(makeFragmentFromPlainText('😀😀😀😀'), fixed(12));
  const texts = emoji.lines.flatMap((line) => line.runs.map((run) => run.text));
  expect(texts.join('')).toBe('😀😀😀😀');
  for (const text of texts) {
    for (const character of text) {
      const point = character.codePointAt(0)!;
      expect(point < 0xd800 || point > 0xdfff).toBe(true);
    }
  }
});

it('keeps a word within its line and preserves a long word beside short ones', () => {
  const layout = layoutTextDoc(
    makeFragmentFromParagraphs([
      'short',
      'hi antidisestablishmentarianism bye',
    ]),
    fixed(60),
  );
  const short = layout.lines.filter((line) => line.paragraphIndex === 0);
  const mixed = layout.lines.filter((line) => line.paragraphIndex === 1);
  expect(short).toHaveLength(1);
  expect(textOf(short)).toBe('short');
  expect(mixed.length).toBeGreaterThan(1);
  const word = textOf(mixed);
  expect(word).toContain('antidisestablishmentarianism');
  expect(word).toMatch(/^hi.*bye$/);
});

it('preserves empty paragraphs and runs of whitespace within a fixed box', () => {
  const layout = layoutTextDoc(
    makeFragmentFromParagraphs(['', 'word1    word2']),
    fixed(200),
  );
  expect(layout.lines).toHaveLength(2);
  expect(layout.lines[0]).toMatchObject({ runs: [], inlineSize: 0 });
  expect(textOf([layout.lines[1]!]).replace(/\s+/g, ' ').trim()).toBe(
    'word1 word2',
  );
});

it('starts the continuation with the next word and reassembles an unspaced token', () => {
  const layout = layoutTextDoc(
    makeFragmentFromParagraphs(['word1 word2', 'abcdefghijklmnopqrstuvwxyz']),
    fixed(50),
  );
  const first = layout.lines.filter((line) => line.paragraphIndex === 0);
  const second = layout.lines.filter((line) => line.paragraphIndex === 1);
  expect(first.length).toBeGreaterThan(1);
  expect(textOf([first[1]!]).trimStart()).toContain('word2');
  expect(second.length).toBeGreaterThan(1);
  expect(textOf(second)).toBe('abcdefghijklmnopqrstuvwxyz');
});

it('does not wrap with NaN, zero, or negative width', () => {
  const sentence = 'hello world foo bar baz';
  const fragment = makeFragmentFromPlainText(sentence);
  for (const width of [NaN, -50, 0]) {
    const layout = layoutTextDoc(fragment, fixed(width));
    expect(layout.lines).toHaveLength(1);
    expect(textOf(layout.lines)).toBe(sentence);
  }
});

it('preserves bold and fill marks on separately wrapped paragraphs', () => {
  const layout = layoutTextDoc(
    makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'bold text that wraps in a narrow box here',
            marks: { fontWeight: 700 },
          },
        ],
      },
      {
        type: 'paragraph',
        runs: [
          {
            text: 'red text that will wrap across lines',
            marks: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
          },
        ],
      },
    ]),
    fixed(80),
  );
  const bold = layout.lines.filter((line) => line.paragraphIndex === 0);
  const red = layout.lines.filter((line) => line.paragraphIndex === 1);
  expect(bold.length).toBeGreaterThan(1);
  expect(red.length).toBeGreaterThan(1);
  for (const run of bold.flatMap((line) => line.runs))
    expect(run.fontWeight).toBe(700);
  for (const run of red.flatMap((line) => line.runs))
    expect(cssToRgba(run.color)).toEqual({ r: 1, g: 0, b: 0, a: 1 });
});
