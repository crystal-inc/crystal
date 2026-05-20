import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

describe('layoutTextDoc — list edge cases', () => {
  describe('single-item list', () => {
    it('bullet list with single item still renders the bullet prefix', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Only item' }] }] },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.listPrefix?.glyph).toBe('\u2022');
    });

    it('ordered list with single item renders prefix "1."', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'ordered_list',
          items: [
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'First' }] }] },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.listPrefix?.glyph).toBe('1.');
    });
  });

  describe('list item with multiple paragraphs inside', () => {
    it('only the first paragraph of a list_item carries the list prefix', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            {
              paragraphs: [
                { type: 'paragraph', runs: [{ text: 'First para of item' }] },
                { type: 'paragraph', runs: [{ text: 'Second para of item' }] },
              ],
            },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(2);
      // First line (first paragraph of the item) → has list prefix.
      expect(layout.lines[0]!.listPrefix?.glyph).toBe('\u2022');
      // Second line (second paragraph of same item) → no list prefix.
      expect(layout.lines[1]!.listPrefix).toBe(null);
    });

    it('paragraphSpacing applies between the two paragraphs inside a list_item', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            {
              paragraphs: [
                { type: 'paragraph', runs: [{ text: 'First' }] },
                { type: 'paragraph', attrs: { paragraphSpacing: 10 }, runs: [{ text: 'Second' }] },
              ],
            },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(2);
      // Second paragraph in the item uses paragraphSpacing (pIdx>0, not a
      // first-paragraph-of-listItem, so paragraphSpacing fires).
      expect(layout.lines[1]!.spacingAbove).toBe(10);
    });
  });

  describe('mixed list types in same doc', () => {
    it('bullet and ordered lists are independent — each starts at item 1', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Intro' }] },
        {
          type: 'bullet_list',
          items: [
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Bullet A' }] }] },
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Bullet B' }] }] },
          ],
        },
        {
          type: 'ordered_list',
          items: [
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Ordered 1' }] }] },
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Ordered 2' }] }] },
          ],
        },
        { type: 'paragraph', runs: [{ text: 'Outro' }] },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      // Intro + Bullet A + Bullet B + Ordered 1 + Ordered 2 + Outro = 6 lines.
      expect(layout.lines).toHaveLength(6);
      // Bullet list items (lines 1, 2).
      expect(layout.lines[1]!.listPrefix?.glyph).toBe('\u2022');
      expect(layout.lines[2]!.listPrefix?.glyph).toBe('\u2022');
      // Ordered list items — restart at 1 (lines 3, 4).
      expect(layout.lines[3]!.listPrefix?.glyph).toBe('1.');
      expect(layout.lines[4]!.listPrefix?.glyph).toBe('2.');
      // No prefix on plain paragraphs (lines 0, 5).
      expect(layout.lines[0]!.listPrefix).toBe(null);
      expect(layout.lines[5]!.listPrefix).toBe(null);
    });

    it('listSpacing is independent per list — spacing does not bleed across lists', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            { attrs: { listSpacing: 5 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'a' }] }] },
            { attrs: { listSpacing: 5 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'b' }] }] },
          ],
        },
        {
          type: 'ordered_list',
          items: [
            // First item of ordered list — should have spacingAbove=0 (first in its list).
            { attrs: { listSpacing: 20 }, paragraphs: [{ type: 'paragraph', runs: [{ text: '1' }] }] },
            { attrs: { listSpacing: 20 }, paragraphs: [{ type: 'paragraph', runs: [{ text: '2' }] }] },
          ],
        },
      ]);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      // lines: a, b, 1, 2
      expect(layout.lines).toHaveLength(4);
      // "a" is first in bullet list → no spacing.
      expect(layout.lines[0]!.spacingAbove).toBe(0);
      // "b" is second in bullet list → listSpacing=5.
      expect(layout.lines[1]!.spacingAbove).toBe(5);
      // "1" is FIRST in ordered list → no spacing (even though it follows
      // the bullet list above it).
      expect(layout.lines[2]!.spacingAbove).toBe(0);
      // "2" is second in ordered list → listSpacing=20.
      expect(layout.lines[3]!.spacingAbove).toBe(20);
    });
  });
});
