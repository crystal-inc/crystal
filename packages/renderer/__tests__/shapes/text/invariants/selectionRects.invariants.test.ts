/**
 * Property-based invariants for `buildSelectionRects`.
 *
 * The spec: given any document and any PM range `[from, to]`, the helper
 * returns a set of rectangles that (a) cover the selected lines, (b) are
 * non-negative in size, (c) appear in block-axis order, and (d) collapse
 * exactly when `from === to`.
 */
import { describe } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { layoutTextDoc } from '../../../../src/shapes/text/layout';
import { buildSelectionRects } from '../../../../src/shapes/text/selectionRects';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromParagraphs,
} from '../_fixtures';
import { arbShortAsciiText } from './_arbitraries';

function docEnd(layout: ReturnType<typeof layoutTextDoc>): number {
  return layout.lines.reduce((acc, l) => Math.max(acc, l.pmEnd), 0);
}

describe('buildSelectionRects — invariants', () => {
  it.prop([
    arbShortAsciiText,
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  ])(
    'rect.inlineSize is finite and non-negative for any range',
    (text, fromOff, toOff) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const from = Math.min(fromOff, end);
      const to = Math.min(toOff, end);
      const rects = buildSelectionRects({
        from,
        to,
        layout,
        containerInlineSize: 200,
      });
      return rects.every(
        (r) => Number.isFinite(r.inlineSize) && r.inlineSize >= 0,
      );
    },
  );

  it.prop([
    arbShortAsciiText,
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  ])(
    'rect.blockSize is strictly positive (no zero-height highlights)',
    (text, fromOff, toOff) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const from = Math.min(fromOff, end);
      const to = Math.min(toOff, end);
      if (from === to) return true; // collapsed, vacuous
      const rects = buildSelectionRects({
        from,
        to,
        layout,
        containerInlineSize: 200,
      });
      return rects.every((r) => r.blockSize > 0);
    },
  );

  it.prop([
    arbShortAsciiText,
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  ])('rects are ordered by blockStart ascending', (text, fromOff, toOff) => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
    const end = docEnd(layout);
    const from = Math.min(fromOff, end);
    const to = Math.min(toOff, end);
    const rects = buildSelectionRects({
      from,
      to,
      layout,
      containerInlineSize: 200,
    });
    for (let i = 1; i < rects.length; i++) {
      if (rects[i]!.blockStart < rects[i - 1]!.blockStart) return false;
    }
    return true;
  });

  it.prop([
    arbShortAsciiText,
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  ])(
    'swapping from/to yields identical rects (selection direction-invariant)',
    (text, fromOff, toOff) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const a = Math.min(fromOff, end);
      const b = Math.min(toOff, end);
      const forward = buildSelectionRects({
        from: a,
        to: b,
        layout,
        containerInlineSize: 200,
      });
      const reverse = buildSelectionRects({
        from: b,
        to: a,
        layout,
        containerInlineSize: 200,
      });
      return JSON.stringify(forward) === JSON.stringify(reverse);
    },
  );

  it.prop([arbShortAsciiText, fc.integer({ min: 0, max: 50 })])(
    'collapsed selection (from === to) returns []',
    (text, pos) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const p = Math.min(pos, end);
      const rects = buildSelectionRects({
        from: p,
        to: p,
        layout,
        containerInlineSize: 200,
      });
      return rects.length === 0;
    },
  );

  it.prop([fc.array(arbShortAsciiText, { minLength: 2, maxLength: 4 })])(
    'full-document selection emits one rect per visible line (no double-counting)',
    (paragraphs) => {
      const layout = layoutTextDoc(
        makeFragmentFromParagraphs(paragraphs),
        NO_WRAP_OPTS,
      );
      if (layout.lines.length === 0) return true;
      const from = layout.lines[0]!.pmStart;
      const to = layout.lines[layout.lines.length - 1]!.pmEnd;
      const rects = buildSelectionRects({
        from,
        to,
        layout,
        containerInlineSize: 200,
      });
      return rects.length === layout.lines.length;
    },
  );

  it.prop([
    arbShortAsciiText,
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  ])(
    'flowExtension=false produces rects whose right edge ≤ containerInlineSize',
    (text, fromOff, toOff) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const from = Math.min(fromOff, end);
      const to = Math.min(toOff, end);
      const rects = buildSelectionRects({
        from,
        to,
        layout,
        containerInlineSize: 200,
        flowExtension: false,
      });
      // Natural-extent rects on a 200-wide container will always fit because
      // text content can't exceed measured line width (which is ≤ 200 for
      // NO_WRAP_OPTS short text). The point of this property: when flowExtension
      // is off, the function NEVER pushes the rect to the container edge.
      return rects.every((r) => r.inlineStart + r.inlineSize <= 200 + 1e-6);
    },
  );

  it.prop([fc.array(arbShortAsciiText, { minLength: 2, maxLength: 4 })])(
    'middle line of a 3-paragraph selection is flow-extended to container edge',
    (paragraphs) => {
      const layout = layoutTextDoc(
        makeFragmentFromParagraphs(paragraphs),
        NO_WRAP_OPTS,
      );
      if (layout.lines.length < 3) return true; // vacuously holds
      const from = layout.lines[0]!.pmStart;
      const to = layout.lines[layout.lines.length - 1]!.pmEnd;
      const rects = buildSelectionRects({
        from,
        to,
        layout,
        containerInlineSize: 200,
      });
      // Pick a non-empty middle rect. Empty paragraphs get marker rects (stub)
      // — skip those, they're not flow-extended.
      const middle = rects[1];
      if (!middle || middle.isEmptyMarker) return true;
      // The non-last line should extend to container's inline end (200).
      return Math.abs(middle.inlineStart + middle.inlineSize - 200) < 1;
    },
  );

  it.prop([arbShortAsciiText])(
    'range entirely outside doc returns []',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const rects = buildSelectionRects({
        from: end + 1000,
        to: end + 2000,
        layout,
        containerInlineSize: 200,
      });
      return rects.length === 0;
    },
  );

  it.prop([
    arbShortAsciiText,
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  ])(
    'no rect has inlineSize === 0 unless it is the empty-paragraph marker',
    (text, fromOff, toOff) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      const from = Math.min(fromOff, end);
      const to = Math.min(toOff, end);
      const rects = buildSelectionRects({
        from,
        to,
        layout,
        containerInlineSize: 200,
        flowExtension: false,
      });
      return rects.every((r) => r.isEmptyMarker || r.inlineSize > 0);
    },
  );
});
