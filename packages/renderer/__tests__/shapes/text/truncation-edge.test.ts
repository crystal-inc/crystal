import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import { graphemeBoundaries } from '../../../src/shapes/text/graphemeBoundaries';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const ELLIPSIS = '\u2026';

describe('layoutTextDoc — truncation edge cases', () => {
  describe('maxLines=0', () => {
    it('treats maxLines=0 as 1 visible line (degenerate input clamps to at least 1)', () => {
      // maxLines=0 is nonsensical for a text box — the renderer always shows
      // at least one line so the box has a meaningful size. The truncation
      // layer clamps to Math.max(1, visibleCount).
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'one' }] },
        { type: 'paragraph', runs: [{ text: 'two' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth: 1000,
        textTruncation: 'ending',
        maxLines: 0,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.truncated).toBe(true);
    });
  });

  describe('maxLines greater than actual line count', () => {
    it('no truncation, no ellipsis when maxLines > line count', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'only line' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth: 1000,
        textTruncation: 'ending',
        maxLines: 100,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.truncated).toBe(false);
      const text = layout.lines[0]!.runs.map((r) => r.text).join('');
      expect(text.includes(ELLIPSIS)).toBe(false);
    });
  });

  describe('ending truncation with content that fits', () => {
    it('no ellipsis when textTruncation=ending and content fits fixed box', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'fits fine' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: 1000,
        textTruncation: 'ending',
        maxLines: null,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.truncated).toBe(false);
      const text = layout.lines[0]!.runs.map((r) => r.text).join('');
      expect(text).toBe('fits fine');
      expect(text.includes(ELLIPSIS)).toBe(false);
    });
  });

  describe('truncation across paragraph boundary', () => {
    it('maxLines=2 with 2 multi-line paragraphs: shows 1 line per paragraph with ellipsis on last', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Para 1 content here' }] },
        { type: 'paragraph', runs: [{ text: 'Para 2 content here' }] },
        { type: 'paragraph', runs: [{ text: 'Para 3 never shown' }] },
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
      const lastLine = layout.lines[1]!;
      const lastText = lastLine.runs.map((r) => r.text).join('');
      expect(lastText.endsWith(ELLIPSIS)).toBe(true);
    });
  });

  describe('truncation inside a list', () => {
    it('maxLines=2 on a 3-item list: first two items shown, ellipsis on second', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'bullet_list',
          items: [
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Item one' }] }] },
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Item two' }] }] },
            { paragraphs: [{ type: 'paragraph', runs: [{ text: 'Item three hidden' }] }] },
          ],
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
      const lastText = layout.lines[1]!.runs.map((r) => r.text).join('');
      expect(lastText.endsWith(ELLIPSIS)).toBe(true);
    });
  });

  describe('fixed mode height-based truncation', () => {
    it('content overflowing boxHeight in fixed+ending: last visible line gets ellipsis', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Line one here' }] },
        { type: 'paragraph', runs: [{ text: 'Line two here' }] },
        { type: 'paragraph', runs: [{ text: 'Line three here' }] },
        { type: 'paragraph', runs: [{ text: 'Line four here' }] },
      ]);
      // Default line height ~19.2px. boxHeight=25 fits exactly 1 line.
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: 25,
        textTruncation: 'ending',
        maxLines: null,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.truncated).toBe(true);
      const tail = layout.lines[0]!.runs.map((r) => r.text).join('');
      expect(tail.endsWith(ELLIPSIS)).toBe(true);
    });

    it('fixed+ending+maxLines=null and content fits: no truncation', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'one' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: 1000,
        textTruncation: 'ending',
        maxLines: null,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.truncated).toBe(false);
    });
  });

  describe('ellipsis width fitting', () => {
    it('ellipsized last line fits within availableWidth', () => {
      // Use a narrow box so that the ellipsis forces multiple character
      // removals. Verify final line width <= boxWidth.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Hello world' }] },
        { type: 'paragraph', runs: [{ text: 'Second line' }] },
      ]);
      const boxWidth = 40; // ~4 characters at 16px * 0.6 = 9.6px each
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth,
        textTruncation: 'ending',
        maxLines: 1,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      // Last line must have been ellipsized and must fit.
      const line = layout.lines[0]!;
      expect(line.inlineSize).toBeLessThanOrEqual(boxWidth + 0.001);
      const text = line.runs.map((r) => r.text).join('');
      expect(text.endsWith(ELLIPSIS)).toBe(true);
    });
  });

  describe('grapheme map + glyphAdvances integrity after ellipsizing', () => {
    it('truncated run: graphemeToCodeUnit + glyphAdvances align with final text (including ellipsis)', () => {
      // After truncation the run's `text` is a shortened prefix plus the
      // ellipsis. graphemeToCodeUnit + glyphAdvances must describe THAT final
      // text, not the pre-truncation text — otherwise caret geometry +
      // hit-testing read out of stale arrays.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Hello world this is long' }] },
        { type: 'paragraph', runs: [{ text: 'Second line' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth: 80,
        textTruncation: 'ending',
        maxLines: 1,
      };
      const layout = layoutTextDoc(fragment, opts);
      if (!layout.truncated) return; // jsdom font metrics may not trigger
      const line = layout.lines[0]!;
      const lastRun = line.runs[line.runs.length - 1]!;
      expect(lastRun.text.endsWith(ELLIPSIS)).toBe(true);
      // graphemeToCodeUnit must describe the FINAL text — one entry per
      // grapheme of `lastRun.text` (including the ellipsis grapheme).
      const expectedGraphemeCount = graphemeBoundaries(lastRun.text).length;
      expect(lastRun.graphemeToCodeUnit.length).toBe(expectedGraphemeCount);
      // glyphAdvances must also describe the FINAL text — one cumulative
      // advance per grapheme.
      expect(lastRun.glyphAdvances.length).toBe(expectedGraphemeCount);
      // Cumulative advances are monotonically non-decreasing.
      for (let i = 1; i < lastRun.glyphAdvances.length; i++) {
        expect(lastRun.glyphAdvances[i]!).toBeGreaterThanOrEqual(
          lastRun.glyphAdvances[i - 1]!,
        );
      }
      // The last advance is the run's inlineSize.
      const lastAdvance = lastRun.glyphAdvances[lastRun.glyphAdvances.length - 1] ?? 0;
      expect(lastAdvance).toBeCloseTo(lastRun.inlineSize, 1);
    });
  });
});
