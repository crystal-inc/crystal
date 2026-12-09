/**
 * Property-based invariants for the caret-position helpers.
 *
 * Philosophy: derive properties from the SPEC — "for any document, any valid
 * PM position produces a caret with X". If the implementation has a bug, the
 * invariant fails; if the implementation gets a measurement backend upgrade,
 * the invariant still passes because it doesn't pin pixel values.
 */
import { describe } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { layoutTextDoc } from '../../../../src/shapes/text/layout';
import {
  mapPMPosToLayout,
  locatePMPosAtInline,
} from '../../../../src/shapes/text/caretPosition';
import { NO_WRAP_OPTS, makeFragmentFromPlainText } from '../_fixtures';
import { arbAsciiText, arbShortAsciiText } from './_arbitraries';

/** Last PM position that maps to a non-empty line in the layout. */
function docEnd(layout: ReturnType<typeof layoutTextDoc>): number {
  return layout.lines.reduce((acc, l) => Math.max(acc, l.pmEnd), 0);
}

describe('mapPMPosToLayout — invariants', () => {
  it.prop([arbAsciiText])(
    'caret.inlineStart is finite and non-negative for any valid pmPos',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      for (let p = 0; p <= end; p++) {
        const caret = mapPMPosToLayout({
          pmPos: p,
          layout,
          containerInlineSize: 200,
          storedMarks: null,
        });
        if (!Number.isFinite(caret.inlineStart)) return false;
        if (caret.inlineStart < 0) return false;
      }
      return true;
    },
  );

  it.prop([arbAsciiText])(
    'caret.line is always a valid index into layout.lines',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      for (let p = 0; p <= end; p++) {
        const caret = mapPMPosToLayout({
          pmPos: p,
          layout,
          containerInlineSize: 200,
          storedMarks: null,
        });
        if (caret.line < 0 || caret.line >= layout.lines.length) return false;
      }
      return true;
    },
  );

  it.prop([arbAsciiText])(
    'caret.blockSize is strictly positive (there is always a caret to draw)',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      for (let p = 0; p <= end; p++) {
        const caret = mapPMPosToLayout({
          pmPos: p,
          layout,
          containerInlineSize: 200,
          storedMarks: null,
        });
        if (!(caret.blockSize > 0)) return false;
      }
      return true;
    },
  );

  it.prop([arbAsciiText])(
    "within a single line, inlineStart is monotonically non-decreasing across the line's own PM range",
    (text) => {
      // Spec — for any PM position `p` that lands INSIDE a line's own range
      // (`p ∈ [line.pmStart, line.pmEnd]`), walking p forward never moves the
      // caret left in the inline axis. Structural positions BEFORE the first
      // run's pmStart (e.g. the pre-paragraph-open token at pmPos=0) sit at
      // the line's leading edge — covered directly by the pinning tests in
      // `caretPosition.test.ts`; this invariant focuses on the in-line walk.
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      for (const line of layout.lines) {
        if (line.runs.length === 0) continue;
        let lastInline = -Infinity;
        for (let p = line.pmStart; p <= line.pmEnd; p++) {
          const c = mapPMPosToLayout({
            pmPos: p,
            layout,
            containerInlineSize: 200,
            storedMarks: null,
          });
          if (c.line !== layout.lines.indexOf(line)) continue;
          if (c.inlineStart < lastInline - 1e-6) return false;
          lastInline = c.inlineStart;
        }
      }
      return true;
    },
  );

  it.prop([arbAsciiText])(
    'caret blockStart is monotonically non-decreasing as line index increases',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      for (let i = 1; i < layout.lines.length; i++) {
        if (layout.lines[i]!.blockStart < layout.lines[i - 1]!.blockStart)
          return false;
      }
      return true;
    },
  );

  it.prop([arbShortAsciiText])(
    'mapPMPosToLayout / locatePMPosAtInline round-trip preserves pmPos for in-range positions',
    (text) => {
      // Round-trip guarantee: a caret-coord produced by the forward mapping,
      // fed back through `locatePMPosAtInline`, must yield the SAME position
      // when the input was inside an actual line's PM range. The helper may
      // snap to either the leading or trailing edge of the grapheme it
      // identifies (tolerance ≤ 1 source code unit accounts for the snap
      // happening at exact mid-points).
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      for (const line of layout.lines) {
        if (line.runs.length === 0) continue;
        for (let p = line.pmStart; p <= line.pmEnd; p++) {
          const c = mapPMPosToLayout({
            pmPos: p,
            layout,
            containerInlineSize: 200,
            storedMarks: null,
          });
          const caretLine = layout.lines[c.line]!;
          if (caretLine.runs.length === 0) continue;
          const recovered = locatePMPosAtInline({
            line: caretLine,
            targetInlineStart: c.inlineStart,
            containerInlineSize: 200,
          });
          if (Math.abs(recovered - p) > 1) return false;
        }
      }
      return true;
    },
  );

  it.prop([arbAsciiText])(
    'caret never throws for any non-negative integer pmPos within doc bounds',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const end = docEnd(layout);
      for (let p = 0; p <= end; p++) {
        try {
          mapPMPosToLayout({
            pmPos: p,
            layout,
            containerInlineSize: 200,
            storedMarks: null,
          });
        } catch {
          return false;
        }
      }
      return true;
    },
  );

  it.prop([fc.string({ minLength: 50, maxLength: 200 })])(
    'mapPMPosToLayout returns valid line indices across varying doc sizes (binary-search hint)',
    (text) => {
      // `findLineForPos` switched from linear scan to binary search — this
      // property scans positions across moderately large docs to catch any
      // bin-search off-by-one. Real O(log n) verification needs micro-benchmarks;
      // this just ensures correctness under varying input sizes.
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const docSize = layout.lines[layout.lines.length - 1]?.pmEnd ?? 0;
      const step = Math.max(1, Math.floor(docSize / 20));
      for (let p = 0; p <= docSize; p += step) {
        const caret = mapPMPosToLayout({
          pmPos: p,
          layout,
          containerInlineSize: 200,
          storedMarks: null,
        });
        if (caret.line < 0 || caret.line >= layout.lines.length) return false;
      }
      return true;
    },
  );
});

describe('locatePMPosAtInline — invariants', () => {
  it.prop([arbAsciiText, fc.float({ min: -100, max: 500, noNaN: true })])(
    'returns a pmPos within [line.pmStart, line.pmEnd] for any targetInlineStart',
    (text, inline) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const line = layout.lines[0];
      if (!line) return true; // empty doc — vacuously true
      const pos = locatePMPosAtInline({
        line,
        targetInlineStart: inline,
        containerInlineSize: 200,
      });
      return pos >= line.pmStart && pos <= line.pmEnd;
    },
  );

  it.prop([arbAsciiText])(
    'monotonic in targetInlineStart — larger inline never yields smaller pmPos',
    (text) => {
      const layout = layoutTextDoc(
        makeFragmentFromPlainText(text),
        NO_WRAP_OPTS,
      );
      const line = layout.lines[0];
      if (!line || line.runs.length === 0) return true;
      let last = -1;
      // Probe at every glyph boundary plus a step beyond the run end.
      const cap = Math.ceil(line.inlineSize) + 10;
      for (let inline = 0; inline <= cap; inline += 1) {
        const pos = locatePMPosAtInline({
          line,
          targetInlineStart: inline,
          containerInlineSize: 200,
        });
        if (pos < last) return false;
        last = pos;
      }
      return true;
    },
  );
});
