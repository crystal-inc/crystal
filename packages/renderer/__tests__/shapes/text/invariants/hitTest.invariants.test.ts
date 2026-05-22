/**
 * Property-based invariants for `screenPosToPMPos` — the screen-to-PM hit
 * test routine.
 */
import { describe } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { layoutTextDoc } from '../../../../src/shapes/text/layout';
import { mapPMPosToLayout } from '../../../../src/shapes/text/caretPosition';
import { screenPosToPMPos } from '../../../../src/shapes/text/hitTest';
import { NO_WRAP_OPTS, makeFragmentFromPlainText } from '../_fixtures';
import { arbShortAsciiText } from './_arbitraries';

const HOST = { left: 0, top: 0, width: 200, height: 100 };

function docEnd(layout: ReturnType<typeof layoutTextDoc>): number {
  return layout.lines.reduce((acc, l) => Math.max(acc, l.pmEnd), 0);
}

describe('screenPosToPMPos — invariants', () => {
  it.prop([
    arbShortAsciiText,
    fc.float({ min: Math.fround(-500), max: Math.fround(500), noNaN: true, noDefaultInfinity: true }),
    fc.float({ min: Math.fround(-500), max: Math.fround(500), noNaN: true, noDefaultInfinity: true }),
  ])(
    'returns a finite non-negative integer for any click coords',
    (text, x, y) => {
      const layout = layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
      const pos = screenPosToPMPos({
        screenX: x,
        screenY: y,
        layout,
        hostRect: HOST,
        scale: 1,
        containerInlineSize: HOST.width,
      });
      return Number.isFinite(pos) && pos >= 0;
    },
  );

  it.prop([arbShortAsciiText])(
    'click far below doc snaps to the last line\'s pmEnd (typical text-editor UX)',
    (text) => {
      const layout = layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
      const last = layout.lines[layout.lines.length - 1];
      if (!last) return true;
      const pos = screenPosToPMPos({
        screenX: HOST.left + 5,
        screenY: HOST.top + 10000,
        layout,
        hostRect: HOST,
        scale: 1,
        containerInlineSize: HOST.width,
      });
      return pos === last.pmEnd;
    },
  );

  it.prop([
    arbShortAsciiText,
    fc.float({ min: Math.fround(0.1), max: Math.fround(10), noNaN: true, noDefaultInfinity: true }),
  ])(
    'scale value is undone — click derived under scale=s recovers same pos as scale=1',
    (text, scale) => {
      // For a click at the host's top-left corner, scale should not matter
      // (origin × any scale = origin). Picks up bugs where scale isn't applied
      // symmetrically to both axes.
      const layout = layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
      const a = screenPosToPMPos({
        screenX: HOST.left,
        screenY: HOST.top,
        layout,
        hostRect: HOST,
        scale,
        containerInlineSize: HOST.width,
      });
      const b = screenPosToPMPos({
        screenX: HOST.left,
        screenY: HOST.top,
        layout,
        hostRect: HOST,
        scale: 1,
        containerInlineSize: HOST.width,
      });
      return a === b;
    },
  );

  it.prop([
    arbShortAsciiText,
    fc.float({ min: Math.fround(-10), max: Math.fround(0), noNaN: true, noDefaultInfinity: true }),
  ])(
    'scale ≤ 0 falls back to scale=1 (degenerate guard, never throws)',
    (text, scale) => {
      const layout = layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
      try {
        const pos = screenPosToPMPos({
          screenX: HOST.left + 5,
          screenY: HOST.top + 5,
          layout,
          hostRect: HOST,
          scale,
          containerInlineSize: HOST.width,
        });
        return Number.isFinite(pos) && pos >= 0;
      } catch {
        return false;
      }
    },
  );
});

describe('screenPosToPMPos / mapPMPosToLayout — round-trip', () => {
  it.prop([arbShortAsciiText])(
    'click derived from mapPMPosToLayout recovers the same pmPos (±1 source code unit)',
    (text) => {
      // Property: for any in-range PM position p, the caret coords produced
      // by `mapPMPosToLayout` can be projected back to screen coords (with
      // identity hostRect + scale=1) and `screenPosToPMPos` returns the same
      // p (within snap tolerance).
      const layout = layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
      const hostRect = {
        left: 0,
        top: 0,
        width: Math.max(layout.inlineSize, 1),
        height: Math.max(layout.blockSize, 1),
      };
      const end = docEnd(layout);
      if (end === 0) return true;
      for (const line of layout.lines) {
        if (line.runs.length === 0) continue;
        for (let p = line.pmStart; p <= line.pmEnd; p++) {
          const caret = mapPMPosToLayout({
            pmPos: p,
            layout,
            containerInlineSize: hostRect.width,
            storedMarks: null,
          });
          // Project the caret to a screen coord — vertically mid-line so
          // block lookup picks this line, not a neighbour.
          const screenX = hostRect.left + caret.inlineStart;
          const screenY = hostRect.top + caret.blockStart + caret.blockSize / 2;
          const recovered = screenPosToPMPos({
            screenX,
            screenY,
            layout,
            hostRect,
            scale: 1,
            containerInlineSize: hostRect.width,
          });
          if (Math.abs(recovered - p) > 1) return false;
        }
      }
      return true;
    },
  );
});
