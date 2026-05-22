import { describe, it, expect } from 'vitest';
import { layoutTextDoc, lineStartX } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

describe('layoutTextDoc — textAlign', () => {
  it('left alignment keeps lines flush left', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', attrs: { textAlign: 'left' }, runs: [{ text: 'hi' }] },
    ]);
    const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines[0]!.textAlign).toBe('left');
    expect(lineStartX(layout.lines[0]!, 200)).toBe(0);
  });

  it('center alignment shifts line by (availableWidth - width)/2', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', attrs: { textAlign: 'center' }, runs: [{ text: 'hi' }] },
    ]);
    const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
    const layout = layoutTextDoc(fragment, opts);
    const line = layout.lines[0]!;
    expect(line.textAlign).toBe('center');
    const expected = (200 - line.inlineSize) / 2;
    expect(lineStartX(line, 200)).toBeCloseTo(expected, 3);
  });

  it('right alignment pushes line to the right edge', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', attrs: { textAlign: 'right' }, runs: [{ text: 'hi' }] },
    ]);
    const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
    const layout = layoutTextDoc(fragment, opts);
    const line = layout.lines[0]!;
    expect(line.textAlign).toBe('right');
    expect(lineStartX(line, 200)).toBeCloseTo(200 - line.inlineSize, 3);
  });

  describe('justify', () => {
    it('distributes slack on non-last lines of a multi-line paragraph', () => {
      // Long paragraph that wraps to multiple lines so we have a non-last line.
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'aaa bbb ccc ddd eee fff ggg' }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 80 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      const firstLine = layout.lines[0]!;
      const lastLine = layout.lines[layout.lines.length - 1]!;
      expect(firstLine.justifySlack).toBeGreaterThan(0);
      // Last line of paragraph is left-aligned (industry convention).
      expect(lastLine.justifySlack).toBe(0);
    });

    it('leaves single-line paragraphs un-justified', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'hi' }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.justifySlack).toBe(0);
    });

    it('no slack when wrapWidth is infinite (auto-both)', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'aaa bbb ccc' }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'auto-both' };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines[0]!.justifySlack).toBe(0);
    });
  });
});
