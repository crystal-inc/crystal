import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

describe('layoutTextDoc: paragraph and list spacing', () => {
  it('applies spacing and indent once per paragraph and leaves omitted values at zero', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 10, paragraphIndent: 20 },
        runs: [{ text: 'A' }],
      },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 10, paragraphIndent: 15 },
        runs: [{ text: 'aaa bbb ccc ddd eee' }],
      },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 10, paragraphIndent: 30 },
        runs: [{ text: 'B' }],
      },
      { type: 'paragraph', runs: [{ text: 'C' }] },
    ]);
    const { lines } = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 60,
    });
    const firstLines = lines.filter((line) => line.isFirstLineOfParagraph);
    const continuation = lines.filter(
      (line) => line.paragraphIndex === 1 && !line.isFirstLineOfParagraph,
    );

    expect(firstLines.map((line) => line.spacingAbove)).toEqual([0, 10, 10, 0]);
    expect(firstLines.map((line) => line.paragraphIndent)).toEqual([
      20, 15, 30, 0,
    ]);
    expect(continuation.length).toBeGreaterThan(0);
    for (const line of continuation) {
      expect(line.spacingAbove).toBe(0);
      expect(line.paragraphIndent).toBe(0);
    }
  });

  it('retains the height and following paragraph spacing of leading and interior empty lines', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [] },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 15 },
        runs: [{ text: 'Before' }],
      },
      { type: 'paragraph', runs: [] },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 12 },
        runs: [{ text: 'After' }],
      },
    ]);
    const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(lines).toHaveLength(4);
    const [leading, before, middle, after] = lines;
    expect(leading!.runs).toHaveLength(0);
    expect(before!.spacingAbove).toBe(15);
    expect(middle!.runs).toHaveLength(0);
    expect(middle!.blockSize).toBeGreaterThan(0);
    expect(after!.spacingAbove).toBe(12);
    expect(after!.blockStart).toBeGreaterThan(
      middle!.blockStart + middle!.blockSize - 0.001,
    );
  });

  it('retains the text when its first-line indent exceeds the fixed box width', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { paragraphIndent: 500 },
        runs: [{ text: 'abc' }],
      },
    ]);
    const { lines } = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 100,
      boxHeight: 1000,
    });
    expect(
      lines.flatMap((line) => line.runs.map((run) => run.text)).join(''),
    ).toBe('abc');
  });

  it('uses item spacing at the top of list items and suppresses gaps above every list start', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 12 },
        runs: [{ text: 'Paragraph' }],
      },
      {
        type: 'bullet_list',
        items: [
          {
            attrs: { listSpacing: 8 },
            paragraphs: [
              {
                type: 'paragraph',
                attrs: { paragraphSpacing: 99 },
                runs: [{ text: 'Item 1' }],
              },
            ],
          },
          {
            attrs: { listSpacing: 8 },
            paragraphs: [
              {
                type: 'paragraph',
                attrs: { paragraphSpacing: 99 },
                runs: [{ text: 'Item 2' }],
              },
            ],
          },
          {
            attrs: { listSpacing: 8 },
            paragraphs: [{ type: 'paragraph', runs: [{ text: 'Item 3' }] }],
          },
        ],
      },
      {
        type: 'bullet_list',
        items: [
          {
            attrs: { listSpacing: 10 },
            paragraphs: [
              {
                type: 'paragraph',
                runs: [{ text: 'First paragraph of item' }],
              },
              {
                type: 'paragraph',
                attrs: { paragraphIndent: 15 },
                runs: [{ text: 'Second paragraph indented' }],
              },
            ],
          },
        ],
      },
    ]);
    const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(lines.map((line) => line.spacingAbove)).toEqual([0, 0, 8, 8, 0, 0]);
    expect(lines.slice(-2).map((line) => line.paragraphIndent)).toEqual([
      0, 15,
    ]);
    expect(lines.slice(-2).map((line) => line.listIndent)).toEqual([24, 24]);
    expect(lines.at(-2)!.listPrefix?.glyph).toBe('•');
    expect(lines.at(-1)!.listPrefix).toBeNull();
  });

  it('applies signed spacing literally between paragraphs and list items', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: -5 },
        runs: [{ text: 'A' }],
      },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: -5 },
        runs: [{ text: 'B' }],
      },
      {
        type: 'bullet_list',
        items: [
          {
            attrs: { listSpacing: -3 },
            paragraphs: [{ type: 'paragraph', runs: [{ text: 'a' }] }],
          },
          {
            attrs: { listSpacing: -3 },
            paragraphs: [{ type: 'paragraph', runs: [{ text: 'b' }] }],
          },
        ],
      },
    ]);
    const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(lines.map((line) => line.spacingAbove)).toEqual([0, -5, 0, -3]);
  });
});
