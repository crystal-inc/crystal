import { describe, it, expect } from 'vitest';
import { layoutTextDoc, lineStartX } from '../../../src/shapes/text/layout';
import type { LayoutOptions } from '../../../src/shapes/text/types';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

const FIXED: LayoutOptions = {
  ...NO_WRAP_OPTS,
  autoResize: 'fixed',
  boxWidth: 200,
};

describe('layoutTextDoc — textAlign', () => {
  it('places each paragraph independently, including an indented right line and an empty centered line', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { textAlign: 'left' },
        runs: [{ text: 'Left' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'center' },
        runs: [{ text: 'Center' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'right' },
        runs: [{ text: 'Right' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'right', paragraphIndent: 20 },
        runs: [{ text: 'Indented' }],
      },
      { type: 'paragraph', attrs: { textAlign: 'center' }, runs: [] },
    ]);
    const { lines } = layoutTextDoc(fragment, FIXED);
    expect(lines.map((line) => line.textAlign)).toEqual([
      'left',
      'center',
      'right',
      'right',
      'center',
    ]);

    const [left, center, right, indented, empty] = lines;
    expect(lineStartX(left!, 200)).toBe(0);
    expect(lineStartX(center!, 200)).toBeCloseTo(
      (200 - center!.inlineSize) / 2,
      3,
    );
    expect(lineStartX(right!, 200)).toBeCloseTo(200 - right!.inlineSize, 3);
    expect(indented!.paragraphIndent).toBe(20);
    expect(lineStartX(indented!, 200)).toBeCloseTo(
      20 + Math.max(0, 180 - indented!.inlineSize),
      3,
    );
    expect(empty!.runs).toHaveLength(0);
    expect(lineStartX(empty!, 200)).toBe(100);
  });

  it('distributes slack only before the last line of each wrapped paragraph, including indented text', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { textAlign: 'justify' },
        runs: [{ text: 'aaa bbb ccc ddd eee fff ggg' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'justify' },
        runs: [{ text: 'hi' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'justify' },
        runs: [{ text: 'a b c d e f g h i j k l m n o p q r s t' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'justify', paragraphIndent: 20 },
        runs: [{ text: 'aaa bbb ccc ddd eee fff ggg hhh iii jjj kkk lll' }],
      },
    ]);
    const { lines } = layoutTextDoc(fragment, { ...FIXED, boxWidth: 80 });
    const first = lines.filter((line) => line.paragraphIndex === 0);
    const single = lines.filter((line) => line.paragraphIndex === 1);
    const last = lines.filter((line) => line.paragraphIndex === 2);
    expect(first.length).toBeGreaterThan(1);
    expect(first[0]!.justifySlack).toBeGreaterThan(0);
    expect(first.at(-1)!.justifySlack).toBe(0);
    expect(single.map((line) => line.justifySlack)).toEqual([0]);
    expect(last.length).toBeGreaterThan(1);
    expect(last.slice(0, -1).every((line) => line.justifySlack >= 0)).toBe(
      true,
    );
    expect(last.at(-1)!.justifySlack).toBe(0);

    const indented = lines.filter((line) => line.paragraphIndex === 3);
    expect(indented.length).toBeGreaterThan(1);
    expect(indented[0]!.paragraphIndent).toBe(20);
    for (const line of indented.slice(1)) expect(line.paragraphIndent).toBe(0);
    expect(indented.at(-1)!.justifySlack).toBe(0);

    // The clipped line had slack before truncation because its paragraph continues.
    expect(first[1]!.justifySlack).toBeGreaterThan(0);
    const clipped = layoutTextDoc(fragment, {
      ...FIXED,
      autoResize: 'auto-height',
      boxWidth: 80,
      textTruncation: 'ending',
      maxLines: 2,
    });
    expect(clipped.truncated).toBe(true);
    expect(clipped.lines).toHaveLength(2);
    const clippedLine = clipped.lines[1]!;
    expect(clippedLine.runs.map((run) => run.text).join('')).toBe('ccc ddd…');
    expect(clippedLine.justifySlack).toBe(0);
  });

  it('gives unwrapped justified text no slack and clamps the offset of over-wide centered text', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { textAlign: 'justify' },
        runs: [{ text: 'aaa bbb ccc' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'center' },
        runs: [
          { text: 'Very long line that exceeds the box width by a lot here' },
        ],
      },
    ]);
    const { lines } = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      boxWidth: 10,
    });
    expect(lines).toHaveLength(2);
    const [justified, centered] = lines;
    expect(justified!.justifySlack).toBe(0);
    expect(centered!.inlineSize).toBeGreaterThan(10);
    expect(lineStartX(centered!, 10)).toBe(0);
  });
});
