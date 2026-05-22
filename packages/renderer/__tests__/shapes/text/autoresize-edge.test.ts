import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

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

const DEFAULT_LINE_HEIGHT = 16 * 1.2; // 16px fontSize * 1.2 auto multiplier

describe('layoutTextDoc — autoResize edge cases', () => {
  describe('empty paragraph (no text nodes)', () => {
    it('fixed — returns one line with default height and no runs', () => {
      const fragment = makeEmptyParagraphFragment();
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 200,
        boxHeight: 200,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs).toHaveLength(0);
      expect(layout.lines[0]!.blockSize).toBeCloseTo(DEFAULT_LINE_HEIGHT, 3);
    });

    it('auto-height — returns one empty line at default height', () => {
      const fragment = makeEmptyParagraphFragment();
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth: 200,
        boxHeight: 0,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs).toHaveLength(0);
      expect(layout.lines[0]!.blockSize).toBeCloseTo(DEFAULT_LINE_HEIGHT, 3);
    });

    it('auto-width — returns one empty line at default height', () => {
      const fragment = makeEmptyParagraphFragment();
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-width',
        boxWidth: 200,
        boxHeight: 0,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs).toHaveLength(0);
      expect(layout.lines[0]!.blockSize).toBeCloseTo(DEFAULT_LINE_HEIGHT, 3);
    });

    it('auto-both — returns one empty line at default height', () => {
      const fragment = makeEmptyParagraphFragment();
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-both',
        boxWidth: 200,
        boxHeight: 0,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs).toHaveLength(0);
      expect(layout.lines[0]!.blockSize).toBeCloseTo(DEFAULT_LINE_HEIGHT, 3);
    });
  });

  describe('auto-width multi-paragraph clipping', () => {
    it('only emits first paragraph first line even when doc has many paragraphs', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'First' }] },
        { type: 'paragraph', runs: [{ text: 'Second' }] },
        { type: 'paragraph', runs: [{ text: 'Third' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'auto-width' };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs[0]!.text).toBe('First');
    });

    it('single paragraph with content that would wrap — still one line', () => {
      // In auto-width mode the wrap width is infinite, so the paragraph
      // never wraps. Content is all on one line regardless of "boxWidth".
      const longText = 'word '.repeat(20).trim();
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: longText }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-width',
        boxWidth: 10, // would force many wraps in fixed mode — ignored here
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
    });
  });

  describe('auto-both with empty paragraph followed by content', () => {
    it('empty paragraph height contributes to total before content paragraph', () => {
      // Empty para followed by content. Build with no text nodes in the first
      // paragraph (ProseMirror disallows text('')).
      const ydoc2 = new Y.Doc();
      const emptyThenContent = ydoc2.get('t', Y.XmlFragment);
      const docNode2 = textSchema.nodes.doc!.create(null, [
        textSchema.nodes.paragraph!.create(null, []),
        textSchema.nodes.paragraph!.create(null, textSchema.text('B')),
      ]);
      prosemirrorJSONToYXmlFragment(textSchema, docNode2.toJSON(), emptyThenContent);
      const fragment = emptyThenContent;
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'auto-both' };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(2);
      // Second line's y must be at least one line-height below the first's.
      const firstLineHeight = layout.lines[0]!.blockSize;
      expect(layout.lines[1]!.blockStart).toBeGreaterThanOrEqual(firstLineHeight);
    });
  });

  describe('fixed mode — content perfectly fills boxHeight', () => {
    it('no overflow, no truncation when content fits exactly', () => {
      // Three short lines each at DEFAULT_LINE_HEIGHT (~19.2 px each = 57.6px).
      // boxHeight is set to exactly their total so all three fit.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
        { type: 'paragraph', runs: [{ text: 'B' }] },
        { type: 'paragraph', runs: [{ text: 'C' }] },
      ]);
      const exactHeight = DEFAULT_LINE_HEIGHT * 3;
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: exactHeight,
        textTruncation: 'ending',
        maxLines: null,
      };
      const layout = layoutTextDoc(fragment, opts);
      // All 3 lines fit — no truncation.
      expect(layout.lines).toHaveLength(3);
      expect(layout.truncated).toBe(false);
    });
  });
});
