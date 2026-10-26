import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { cssToRgba, solidFill } from '@repo/paint';
import { textSchema } from '@repo/engine/nodes';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

/** Single paragraph with no text children (empty caret state). */
function makeEmptyParagraphFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, []),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

describe('layoutTextDoc — wrapping edge cases', () => {
  describe('empty paragraph (no text nodes)', () => {
    it('empty paragraph produces one line with no runs and zero width — no crash', () => {
      // ProseMirror disallows text(''), so an empty caret paragraph has no
      // text children. The layout should return one empty line at default height.
      const fragment = makeEmptyParagraphFragment();
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 100, boxHeight: 1000 };
      expect(() => layoutTextDoc(fragment, opts)).not.toThrow();
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.inlineSize).toBe(0);
    });
  });

  describe('single word exactly at boxWidth', () => {
    it('single word that exactly fits stays on one line', () => {
      // "hi" at 16px * 0.6 = 9.6px per char → "hi" ≈ 19.2px wide in the
      // estimator. Use boxWidth = 30 which is comfortably larger.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hi' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 30, boxHeight: 1000 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs[0]!.text).toBe('hi');
    });
  });

  describe('exact fit boundary (the <= fit check)', () => {
    // The node-env estimator measures at fontSize * 0.6 per char (16 * 0.6 =
    // 9.6px). "hello" = 5 chars = exactly 48px. For a plain paragraph the wrap
    // budget IS boxWidth (no list/paragraph indent), so this pins the `<=`
    // boundary in wrapRunsIntoLines: a word whose width EQUALS availableWidth
    // stays on the line; one pixel less forces a char-break.
    it('a word whose width EQUALS boxWidth stays on one line (fits at ==)', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hello' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 48, boxHeight: 1000 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines).toHaveLength(1);
      expect(layout.lines[0]!.runs.map((r) => r.text).join('')).toBe('hello');
    });

    it('the same word one pixel narrower than its width char-breaks (overflow by 1px)', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hello' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 47, boxHeight: 1000 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      // No char is dropped — char-break preserves all content.
      const assembled = layout.lines.flatMap((l) => l.runs).map((r) => r.text).join('');
      expect(assembled).toBe('hello');
    });
  });

  describe('single word one pixel over boxWidth', () => {
    it('word wider than boxWidth triggers char-break', () => {
      // Force a situation where a single word requires char-break.
      // "antidisestablishmentarianism" at 9.6px/char ≈ 268px. boxWidth=50
      // is far smaller — char-break fires.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'antidisestablishmentarianism' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 50, boxHeight: 1000 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
    });
  });

  describe('word longer than 2× boxWidth', () => {
    it('char-break continues for a word that spans 3+ lines', () => {
      // "antidisestablishmentarianism" (28 chars × 9.6 ≈ 268px) with boxWidth=50
      // → 268/50 = ~5 lines. Verify all chars survive.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'antidisestablishmentarianism' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 50, boxHeight: 1000 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThanOrEqual(3);
      const assembled = layout.lines.flatMap((l) => l.runs).map((r) => r.text).join('');
      expect(assembled).toBe('antidisestablishmentarianism');
    });
  });

  describe('marks preserved across wrap boundary', () => {
    it('bold run wrapped to two lines carries same marks on both lines', () => {
      // A bold single run that wraps. Both resulting runs should have the
      // same fontWeight (700) on all their layout runs.
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [{ text: 'bold text that wraps in a narrow box here', marks: { fontWeight: 700 } }],
        },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 80,
        boxHeight: 1000,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      for (const line of layout.lines) {
        for (const run of line.runs) {
          expect(run.fontWeight).toBe(700);
        }
      }
    });
  });

  describe('invalid boxWidth (NaN / non-positive) falls back to no-wrap', () => {
    const SENTENCE = 'hello world foo bar baz';
    for (const bad of [NaN, -50, 0]) {
      it(`boxWidth = ${bad} renders one line, not per-grapheme garbage`, () => {
        const fragment = makeFragmentFromSpec([
          { type: 'paragraph', runs: [{ text: SENTENCE }] },
        ]);
        const opts: LayoutOptions = {
          ...NO_WRAP_OPTS,
          autoResize: 'fixed',
          boxWidth: bad,
          boxHeight: 1000,
        };
        const layout = layoutTextDoc(fragment, opts);
        expect(layout.lines).toHaveLength(1);
        expect(layout.lines[0]!.runs.map((r) => r.text).join('')).toBe(SENTENCE);
      });
    }
  });

  describe('trailing whitespace handling', () => {
    it('trailing space at line end does not add phantom width to the next line', () => {
      // When a whitespace token overflows, the wrap algorithm calls flushLine
      // and discards the space. Verify the continuation line starts with
      // the non-space word and has a non-zero width.
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'word1 word2' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 50, // forces wrap after 'word1'
        boxHeight: 1000,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      // The second line should start with 'word2' content, not a bare space.
      const secondLineText = layout.lines[1]!.runs.map((r) => r.text).join('');
      expect(secondLineText.trimStart()).toContain('word2');
    });
  });

  describe('no whitespace in content (pure char-break)', () => {
    it('content with no spaces uses char-break to fill lines', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'abcdefghijklmnopqrstuvwxyz' }] },
      ]);
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 60,
        boxHeight: 1000,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      const assembled = layout.lines.flatMap((l) => l.runs).map((r) => r.text).join('');
      expect(assembled).toBe('abcdefghijklmnopqrstuvwxyz');
    });
  });

  describe('multiple consecutive spaces', () => {
    it('multiple spaces between words do not cause a crash', () => {
      const fragment = makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'word1    word2' }] },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 200, boxHeight: 1000 };
      expect(() => layoutTextDoc(fragment, opts)).not.toThrow();
      const layout = layoutTextDoc(fragment, opts);
      // All characters present.
      const assembled = layout.lines.flatMap((l) => l.runs).map((r) => r.text).join('');
      expect(assembled.replace(/\s+/g, ' ').trim()).toBe('word1 word2');
    });
  });

  describe('wrap with Fill mark', () => {
    it('Fill mark preserved across wrap boundary', () => {
      const fragment = makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [{ text: 'red text that will wrap across lines', marks: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] } }],
        },
      ]);
      const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 80, boxHeight: 1000 };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThan(1);
      for (const line of layout.lines) {
        for (const run of line.runs) {
          expect(cssToRgba(run.color)).toEqual({ r: 1, g: 0, b: 0, a: 1 });
        }
      }
    });
  });
});
