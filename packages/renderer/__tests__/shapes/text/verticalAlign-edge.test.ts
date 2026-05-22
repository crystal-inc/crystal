import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const DEFAULT_LINE_HEIGHT = 16 * 1.2;

/** Build a fragment containing a single empty paragraph (no text nodes). */
function makeEmptyParagraphFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, []),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

describe('layoutTextDoc — verticalAlign edge cases (fixed mode)', () => {
  describe('content taller than box', () => {
    it('middle: content overflows box — no offset applied when slack is negative', () => {
      // When content is taller than boxHeight, slack < 0. verticalAlign.ts
      // skips the offset (slack <= 0 guard). The first line stays at y=0.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
        { type: 'paragraph', runs: [{ text: 'B' }] },
        { type: 'paragraph', runs: [{ text: 'C' }] },
        { type: 'paragraph', runs: [{ text: 'D' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: 10, // much less than 4 × 19.2 ≈ 76.8
        verticalAlign: 'middle',
        textTruncation: 'none',
      };
      const layout = layoutTextDoc(fragment, opts);
      // First line at y=0 — no negative offset applied.
      expect(layout.lines[0]!.blockStart).toBe(0);
    });

    it('bottom: content overflows box — first line stays at y=0 (no negative offset)', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
        { type: 'paragraph', runs: [{ text: 'B' }] },
        { type: 'paragraph', runs: [{ text: 'C' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: 10,
        verticalAlign: 'bottom',
        textTruncation: 'none',
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines[0]!.blockStart).toBe(0);
    });
  });

  describe('single line in fixed + bottom', () => {
    it('one line sits at bottom edge of box', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hi' }] },
      ]);
      const boxHeight = 100;
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight,
        verticalAlign: 'bottom',
      };
      const layout = layoutTextDoc(fragment, opts);
      const line = layout.lines[0]!;
      // Line bottom edge = blockStart + blockSize should equal boxHeight.
      expect(line.blockStart + line.blockSize).toBeCloseTo(boxHeight, 3);
    });
  });

  describe('empty paragraph in fixed + middle', () => {
    it('empty paragraph line is centered vertically', () => {
      // Build a fragment with one empty paragraph (no text nodes).
      const fragment = makeEmptyParagraphFragment();
      const boxHeight = 200;
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight,
        verticalAlign: 'middle',
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      const line = layout.lines[0]!;
      const expected = (boxHeight - line.blockSize) / 2;
      expect(line.blockStart).toBeCloseTo(expected, 3);
    });
  });

  describe('multiple lines in fixed + middle', () => {
    it('multi-line block is centered as a unit', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
        { type: 'paragraph', runs: [{ text: 'B' }] },
      ]);
      const boxHeight = 500;
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight,
        verticalAlign: 'middle',
      };
      const layout = layoutTextDoc(fragment, opts);
      // After applyVerticalAlign the blockStart values include the offset.
      // The content height (pre-offset) is: span from first line's pre-shift
      // blockStart=0 to last line's bottom. We recover it as:
      //   contentHeight = lastLine.blockStart - firstLine.blockStart + lastLine.blockSize
      // (the offset cancels out in the difference).
      const lastLine = layout.lines[layout.lines.length - 1]!;
      const firstLine = layout.lines[0]!;
      const contentHeight = lastLine.blockStart - firstLine.blockStart + lastLine.blockSize;
      const expectedFirstY = (boxHeight - contentHeight) / 2;
      expect(firstLine.blockStart).toBeCloseTo(expectedFirstY, 3);
    });
  });

  describe('verticalAlign ignored in non-fixed modes', () => {
    it('auto-height ignores verticalAlign — content starts at y=0', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hi' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxHeight: 1000,
        verticalAlign: 'bottom',
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines[0]!.blockStart).toBe(0);
    });
  });

  describe('negative slack guard', () => {
    it('slack never negative — first line y always >= 0 for any verticalAlign', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'line one' }] },
        { type: 'paragraph', runs: [{ text: 'line two' }] },
      ]);
      for (const verticalAlign of ['top', 'middle', 'bottom'] as const) {
        const opts: LayoutOptions = {
          ...NO_WRAP_OPTS,
          autoResize: 'fixed',
          boxWidth: 1000,
          boxHeight: 5, // tiny box — definitely overflowing
          verticalAlign,
          textTruncation: 'none',
        };
        const layout = layoutTextDoc(fragment, opts);
        for (const line of layout.lines) {
          expect(line.blockStart).toBeGreaterThanOrEqual(0);
        }
      }
    });
  });
});
