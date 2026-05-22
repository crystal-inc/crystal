import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { layoutTextDoc, lineStartX } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

/** Empty paragraph carrying a specific textAlign attribute. */
function makeEmptyParagraphWithAlign(textAlign: string): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create({ textAlign }, []),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

describe('layoutTextDoc — textAlign edge cases', () => {
  describe('justify with single word per line', () => {
    it('single-run single-word line gets no slack (left-aligned)', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', attrs: { textAlign: 'justify' }, runs: [{ text: 'hi' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      // Single-line paragraph last-line rule → justifySlack = 0.
      expect(layout.lines[0]!.justifySlack).toBe(0);
    });

    it('justify non-last line with single-character words gives non-negative slack', () => {
      // "a b c d e f g h" — each word is 1 char. Wrap at a narrow box
      // so we get multiple lines. Non-last lines should have slack >= 0.
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'a b c d e f g h i j k' }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 50 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      const nonLastLines = layout.lines.slice(0, -1);
      for (const line of nonLastLines) {
        expect(line.justifySlack).toBeGreaterThanOrEqual(0);
      }
    });
  });

  describe('justify last-line rule', () => {
    it('last line of any paragraph has justifySlack=0', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'aaa bbb ccc ddd eee fff ggg hhh iii jjj kkk' }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 80 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      const lastLine = layout.lines[layout.lines.length - 1]!;
      expect(lastLine.justifySlack).toBe(0);
    });
  });

  describe('multi-paragraph with different alignments', () => {
    it('each paragraph has its own alignment, independent of others', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', attrs: { textAlign: 'left' }, runs: [{ text: 'Left' }] },
        { type: 'paragraph', attrs: { textAlign: 'center' }, runs: [{ text: 'Center' }] },
        { type: 'paragraph', attrs: { textAlign: 'right' }, runs: [{ text: 'Right' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(3);
      expect(layout.lines[0]!.textAlign).toBe('left');
      expect(layout.lines[1]!.textAlign).toBe('center');
      expect(layout.lines[2]!.textAlign).toBe('right');
    });

    it('lineStartX returns correct offsets for each alignment', () => {
      const boxWidth = 200;
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', attrs: { textAlign: 'left' }, runs: [{ text: 'hi' }] },
        { type: 'paragraph', attrs: { textAlign: 'center' }, runs: [{ text: 'hi' }] },
        { type: 'paragraph', attrs: { textAlign: 'right' }, runs: [{ text: 'hi' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth };
      const layout = layoutTextDoc(fragment, opts);
      const [leftLine, centerLine, rightLine] = layout.lines;

      // left: start at x=0
      expect(lineStartX(leftLine!, boxWidth)).toBe(0);
      // center: start at (boxWidth - lineWidth) / 2
      const expectedCenter = (boxWidth - centerLine!.inlineSize) / 2;
      expect(lineStartX(centerLine!, boxWidth)).toBeCloseTo(expectedCenter, 3);
      // right: start at boxWidth - lineWidth
      expect(lineStartX(rightLine!, boxWidth)).toBeCloseTo(boxWidth - rightLine!.inlineSize, 3);
    });
  });

  describe('right alignment with paragraphIndent', () => {
    it('paragraphIndent is added from the left regardless of right alignment', () => {
      // The spec: paragraphIndent is a left-edge indent on the first line.
      // Right alignment shifts text to the right within the (boxWidth - indent) slot.
      const indent = 20;
      const boxWidth = 200;
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'right', paragraphIndent: indent },
          runs: [{ text: 'hi' }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth };
      const layout = layoutTextDoc(fragment, opts);
      const line = layout.lines[0]!;
      expect(line.paragraphIndent).toBe(indent);
      // lineStartX for right alignment: baseX + offset = indent + (availWidth - lineWidth)
      const availableWidth = boxWidth - indent;
      const expectedX = indent + Math.max(0, availableWidth - line.inlineSize);
      expect(lineStartX(line, boxWidth)).toBeCloseTo(expectedX, 3);
    });
  });

  describe('center alignment with content wider than box', () => {
    it('does not produce a negative start — clamped to 0 offset', () => {
      // When a single non-wrapping run is wider than the box width (e.g. in
      // auto-both mode), there's no slack to distribute. computeAlignmentOffset
      // uses Math.max(0, ...) to clamp, so offset stays at 0.
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'center' },
          runs: [{ text: 'Very long line that exceeds the box width by a lot here' }],
        },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-both',
        boxWidth: 10, // irrelevant in auto-both, but docWidth may exceed it
      };
      const layout = layoutTextDoc(fragment, opts);
      // lineStartX with a very small "effective box" should not go negative.
      const startX = lineStartX(layout.lines[0]!, 10);
      expect(startX).toBeGreaterThanOrEqual(0);
    });
  });

  describe('empty paragraph alignment', () => {
    it('empty paragraph still carries its textAlign attribute', () => {
      // ProseMirror disallows text(''), so empty paragraphs have no text nodes.
      const fragment = makeEmptyParagraphWithAlign('center');
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      // Empty line — textAlign is preserved but lineStartX for 0-width content
      // still computes correctly (no crash, offset == (availWidth - 0) / 2).
      expect(layout.lines[0]!.textAlign).toBe('center');
      expect(() => lineStartX(layout.lines[0]!, 200)).not.toThrow();
    });
  });
});
