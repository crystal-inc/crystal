import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

/** Two-paragraph fragment where para 1 is empty and para 2 has paragraphSpacing. */
function makeEmptyFirstParaThenContent(paragraphSpacing: number): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, []), // empty
    textSchema.nodes.paragraph!.create({ paragraphSpacing }, textSchema.text('B')),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

describe('layoutTextDoc — spacing / indent edge cases', () => {
  describe('paragraphSpacing=0', () => {
    it('no gap between paragraphs when paragraphSpacing defaults to 0', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
        { type: 'paragraph', runs: [{ text: 'B' }] },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines[1]!.spacingAbove).toBe(0);
    });
  });

  describe('paragraphIndent=0', () => {
    it('no offset when paragraphIndent defaults to 0', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines[0]!.paragraphIndent).toBe(0);
    });
  });

  describe('paragraphSpacing on multi-paragraph with leading empty paragraph', () => {
    it('paragraphSpacing is applied above paragraph 2 even though paragraph 1 is empty', () => {
      // Para 1 is empty (no text nodes — ProseMirror disallows text('')).
      // Para 2 has paragraphSpacing=15. The spacing fires because pIdx>0.
      const fragment = makeEmptyFirstParaThenContent(15);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines[1]!.spacingAbove).toBe(15);
    });
  });

  describe('paragraphIndent larger than boxWidth', () => {
    it('does not crash when paragraphIndent exceeds boxWidth in fixed mode', () => {
      // When paragraphIndent > availableWidth, the first line has effectively
      // 0 available width. The wrap algorithm is still called and should not
      // throw. Content may all end up on continuation lines at x=0.
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { paragraphIndent: 500 }, // much wider than boxWidth=100
          runs: [{ text: 'abc' }],
        },
      ]);
      const opts = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed' as const,
        boxWidth: 100,
        boxHeight: 1000,
      };
      expect(() => layoutTextDoc(fragment, opts)).not.toThrow();
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('listSpacing on single-item list', () => {
    it('single list item has no gap above (first item rule)', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            { attrs: { listSpacing: 10 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'Only item' }] }] },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(1);
      // First (and only) item in its list → spacingAbove = 0.
      expect(layout.lines[0]!.spacingAbove).toBe(0);
    });
  });

  describe('paragraphSpacing AND listSpacing combined', () => {
    it('paragraph before list uses paragraphSpacing; list items after first use listSpacing', () => {
      const fragment = makeFragmentFromSpec([
        // Paragraph with spacing.
        { type: 'paragraph', attrs: { paragraphSpacing: 12 }, runs: [{ text: 'Paragraph' }] },
        // Bullet list — its items carry listSpacing.
        {
          type: 'bullet_list',
          items: [
            { attrs: { listSpacing: 8 }, paragraphs: [{ type: 'paragraph', attrs: { paragraphSpacing: 99 }, runs: [{ text: 'Item 1' }] }] },
            { attrs: { listSpacing: 8 }, paragraphs: [{ type: 'paragraph', attrs: { paragraphSpacing: 99 }, runs: [{ text: 'Item 2' }] }] },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      // lines[0] = Paragraph, lines[1] = Item 1, lines[2] = Item 2
      expect(layout.lines).toHaveLength(3);
      // "Paragraph" is the first para in doc, no spacing above.
      expect(layout.lines[0]!.spacingAbove).toBe(0);
      // "Item 1" is the first item in its list — no listSpacing above.
      // Its spacing is driven by pIdx > 0 → paragraphSpacing of the paragraph
      // node inside the list item. But since it IS a listItem first paragraph,
      // the listSpacing path is taken and isFirstItemInList=true → spacingAbove=0.
      expect(layout.lines[1]!.spacingAbove).toBe(0);
      // "Item 2" → listSpacing=8.
      expect(layout.lines[2]!.spacingAbove).toBe(8);
    });
  });

  describe('negative paragraphSpacing / listSpacing', () => {
    it('negative paragraphSpacing does not crash and is applied literally', () => {
      // Negative spacing is technically invalid from a design standpoint, but
      // the layout should not throw. It will produce overlapping lines — that
      // is the caller's concern.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', attrs: { paragraphSpacing: -5 }, runs: [{ text: 'A' }] },
        { type: 'paragraph', attrs: { paragraphSpacing: -5 }, runs: [{ text: 'B' }] },
      ]);
      expect(() => layoutTextDoc(fragment, NO_WRAP_OPTS)).not.toThrow();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      // spacingAbove will be -5 — lines overlap, but no crash.
      expect(layout.lines[1]!.spacingAbove).toBe(-5);
    });

    it('negative listSpacing does not crash', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            { attrs: { listSpacing: -3 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'a' }] }] },
            { attrs: { listSpacing: -3 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'b' }] }] },
          ],
        },
      ]);
      expect(() => layoutTextDoc(fragment, NO_WRAP_OPTS)).not.toThrow();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      // Second item has listSpacing = -3 (literal, no clamping in layout).
      expect(layout.lines[1]!.spacingAbove).toBe(-3);
    });
  });
});
