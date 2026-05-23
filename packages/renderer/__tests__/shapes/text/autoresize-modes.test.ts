import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const SHORT = 'Hello';
const LONG = 'The quick brown fox jumps over the lazy dog';

describe('layoutTextDoc — autoResize modes', () => {
  describe('fixed', () => {
    it('wraps content at boxWidth', () => {
      const fragment = makeFragmentFromSpec([{ type: 'paragraph', runs: [{ text: LONG }] }]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 100,
        boxHeight: 1000,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      for (const line of layout.lines) {
        expect(line.inlineSize).toBeLessThanOrEqual(100 + 0.001);
      }
    });

    it('does NOT slice past boxHeight when textTruncation is none', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'Line 1' }] },
        { type: 'paragraph', runs: [{ text: 'Line 2' }] },
        { type: 'paragraph', runs: [{ text: 'Line 3' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 1000,
        boxHeight: 20, // only one line fits
        textTruncation: 'none',
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(3);
      expect(layout.truncated).toBe(false);
    });
  });

  describe('auto-height', () => {
    it('wraps at boxWidth and grows vertically', () => {
      const fragment = makeFragmentFromSpec([{ type: 'paragraph', runs: [{ text: LONG }] }]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-height',
        boxWidth: 100,
        boxHeight: 10, // box height ignored — height grows with content
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      expect(layout.blockSize).toBeGreaterThan(20);
    });
  });

  describe('auto-width', () => {
    it('renders single line, ignoring boxWidth', () => {
      const fragment = makeFragmentFromSpec([{ type: 'paragraph', runs: [{ text: LONG }] }]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-width',
        boxWidth: 50, // would force wrap if respected
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs[0]!.text).toBe(LONG);
    });

    it('clips to first paragraph first line when multiple paragraphs exist', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: SHORT }] },
        { type: 'paragraph', runs: [{ text: 'Second paragraph not visible' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-width',
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs[0]!.text).toBe(SHORT);
    });
  });

  describe('auto-both', () => {
    it('does not wrap regardless of boxWidth', () => {
      const fragment = makeFragmentFromSpec([{ type: 'paragraph', runs: [{ text: LONG }] }]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'auto-both',
        boxWidth: 30,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs[0]!.text).toBe(LONG);
    });

    it('grows height for multiple paragraphs', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'A' }] },
        { type: 'paragraph', runs: [{ text: 'B' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'auto-both' };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(2);
    });
  });
});
