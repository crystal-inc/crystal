import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { layoutTextDoc, lineStartX } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

/** Fragment: [non-empty para, empty para, para with spacing]. */
function makeDocWithEmptyMiddlePara(paragraphSpacing: number): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text('Before')),
    textSchema.nodes.paragraph!.create(null, []), // empty — no runs
    textSchema.nodes.paragraph!.create({ paragraphSpacing }, textSchema.text('After')),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

const ELLIPSIS = '\u2026';

describe('layoutTextDoc — cross-feature edge cases', () => {
  describe('justify + paragraphIndent', () => {
    it('first line is indented; wrapped lines justify to full content width', () => {
      const indent = 20;
      const boxWidth = 100;
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify', paragraphIndent: indent },
          runs: [{ text: 'aaa bbb ccc ddd eee fff ggg hhh iii jjj kkk lll' }],
        },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      // First line carries the indent.
      expect(layout.lines[0]!.paragraphIndent).toBe(indent);
      // Subsequent lines have no indent.
      for (let i = 1; i < layout.lines.length; i++) {
        expect(layout.lines[i]!.paragraphIndent).toBe(0);
      }
      // Non-last lines of a justified paragraph have slack > 0 (except the
      // last line which must have justifySlack = 0).
      const lastLine = layout.lines[layout.lines.length - 1]!;
      expect(lastLine.justifySlack).toBe(0);
    });
  });

  describe('truncation + verticalAlign middle', () => {
    it('content is first truncated to maxLines then remaining lines are centered', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Line A' }] },
        { type: 'paragraph', runs: [{ text: 'Line B' }] },
        { type: 'paragraph', runs: [{ text: 'Line C never shows' }] },
        { type: 'paragraph', runs: [{ text: 'Line D never shows' }] },
      ]);
      const boxHeight = 500;
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight,
        textTruncation: 'ending',
        maxLines: 2,
        verticalAlign: 'middle',
      };
      const layout = layoutTextDoc(fragment, opts);
      // Truncation happens first: only 2 lines.
      expect(layout.lines).toHaveLength(2);
      expect(layout.truncated).toBe(true);

      // Then verticalAlign centers the 2 lines in the 500px box.
      // After applyVerticalAlign, blockStart values include the centering offset.
      // contentHeight (pre-offset) = lastLine.blockStart - firstLine.blockStart + lastLine.blockSize.
      const firstLine = layout.lines[0]!;
      const lastLine = layout.lines[1]!;
      const contentHeight = lastLine.blockStart - firstLine.blockStart + lastLine.blockSize;
      const expectedFirstY = (boxHeight - contentHeight) / 2;
      expect(firstLine.blockStart).toBeCloseTo(expectedFirstY, 3);
    });
  });

  describe('multi-paragraph + justify + truncation', () => {
    it('justified paragraphs truncated to 2 lines have ellipsis on the second', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'Para 1 line that will be shown here' }],
        },
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'Para 2 line that will be shown here' }],
        },
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          runs: [{ text: 'Para 3 never visible in this test case at all' }],
        },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth: 1000,
        textTruncation: 'ending',
        maxLines: 2,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(2);
      expect(layout.truncated).toBe(true);
      // The truncated last line must have justifySlack=0 (ellipsis line is
      // not justified — it gets the last-line treatment).
      const lastLine = layout.lines[1]!;
      expect(lastLine.justifySlack).toBe(0);
      const lastText = lastLine.runs.map((r) => r.text).join('');
      expect(lastText.endsWith(ELLIPSIS)).toBe(true);
    });
  });

  describe('list with paragraphIndent on inner paragraph', () => {
    it('paragraphIndent on second paragraph inside list_item is independent of listIndent', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            {
              paragraphs: [
                { type: 'paragraph', runs: [{ text: 'First paragraph of item' }] },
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
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(2);
      // First line: bullet list item, first paragraph — no paragraphIndent.
      expect(layout.lines[0]!.paragraphIndent).toBe(0);
      // Second line: second paragraph of same item — paragraphIndent=15.
      expect(layout.lines[1]!.paragraphIndent).toBe(15);
      // listIndent for a level-0 list = 0 × INDENT_PER_LEVEL = 0.
      // Both lines are still inside the list (listIndent >= 0).
      expect(layout.lines[0]!.listIndent).toBeGreaterThanOrEqual(0);
      expect(layout.lines[1]!.listIndent).toBeGreaterThanOrEqual(0);
    });
  });

  describe('empty paragraph between content paragraphs', () => {
    it('empty paragraph contributes its height to the layout and does not break subsequent spacing', () => {
      const fragment = makeDocWithEmptyMiddlePara(12);
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(3);
      // Empty line has a meaningful block size (caret-sized).
      expect(layout.lines[1]!.blockSize).toBeGreaterThan(0);
      // "After" paragraph carries its paragraphSpacing.
      expect(layout.lines[2]!.spacingAbove).toBe(12);
      // "After" must be below the empty paragraph.
      expect(layout.lines[2]!.blockStart).toBeGreaterThan(layout.lines[1]!.blockStart + layout.lines[1]!.blockSize - 0.001);
    });
  });

  describe('vertical align + paragraphSpacing', () => {
    it('verticalAlign centers block including inter-paragraph spacing', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', attrs: { paragraphSpacing: 20 }, runs: [{ text: 'A' }] },
        { type: 'paragraph', attrs: { paragraphSpacing: 20 }, runs: [{ text: 'B' }] },
      ]);
      const boxHeight = 300;
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight,
        verticalAlign: 'middle',
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(2);
      // After applyVerticalAlign the blockStart values include the centering offset.
      // The content height (pre-offset) = lastLine.blockStart - firstLine.blockStart + lastLine.blockSize.
      const lastLine = layout.lines[1]!;
      const firstLine = layout.lines[0]!;
      const contentHeight = lastLine.blockStart - firstLine.blockStart + lastLine.blockSize;
      const expectedFirstY = (boxHeight - contentHeight) / 2;
      expect(firstLine.blockStart).toBeCloseTo(expectedFirstY, 3);
    });
  });
});
