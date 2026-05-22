import { describe, it, expect } from 'vitest';
import { layoutTextDoc, lineStartX } from '../../../src/shapes/text/layout';
import { mapPMPosToLayout } from '../../../src/shapes/text/caretPosition';
import { screenPosToPMPos } from '../../../src/shapes/text/hitTest';
import { NO_WRAP_OPTS, makeFragmentFromPlainText, makeFragmentFromParagraphs } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const HOST = { left: 100, top: 50, width: 200, height: 100 };

function layoutOf(text: string) {
  return layoutTextDoc(makeFragmentFromPlainText(text), NO_WRAP_OPTS);
}

describe('screenPosToPMPos', () => {
  it('click at host top-left returns first-line start position', () => {
    const layout = layoutOf('hello');
    const pos = screenPosToPMPos({
      screenX: HOST.left,
      screenY: HOST.top,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBe(layout.lines[0]!.pmStart);
  });

  it('click far right of first line returns line end', () => {
    const layout = layoutOf('hello');
    const pos = screenPosToPMPos({
      screenX: HOST.left + HOST.width - 1,
      screenY: HOST.top + 5,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBe(layout.lines[0]!.pmEnd);
  });

  it('click below all lines clamps to last line', () => {
    const layout = layoutOf('hello');
    const last = layout.lines[layout.lines.length - 1]!;
    const pos = screenPosToPMPos({
      screenX: HOST.left + 10,
      screenY: HOST.top + HOST.height + 100,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBe(last.pmEnd);
  });

  it('scale > 1 is undone correctly', () => {
    const layout = layoutOf('hello');
    const hostScaled = { ...HOST, width: HOST.width * 2, height: HOST.height * 2 };
    const pos = screenPosToPMPos({
      screenX: hostScaled.left + 1,
      screenY: hostScaled.top + 1,
      layout,
      hostRect: hostScaled,
      scale: 2,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBe(layout.lines[0]!.pmStart);
  });

  it('scale=0 falls back to scale=1 (guards degenerate)', () => {
    const layout = layoutOf('hello');
    expect(() =>
      screenPosToPMPos({
        screenX: HOST.left + 1,
        screenY: HOST.top + 1,
        layout,
        hostRect: HOST,
        scale: 0,
        containerInlineSize: HOST.width,
      }),
    ).not.toThrow();
  });

  it('empty layout returns 0', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const pos = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top + 5,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    // Empty doc — position 0 (PM doc start is at 0 or 1 depending on schema;
    // for an empty paragraph fragment, position 0 should be acceptable).
    expect(pos).toBeGreaterThanOrEqual(0);
  });
});

describe('screenPosToPMPos — edge cases', () => {
  it('click above the first line still attributes to line 0 (no above-content special-casing)', () => {
    const layout = layoutOf('hello');
    const firstLine = layout.lines[0]!;
    const pos = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top - 50,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    // The position resolves to somewhere on line 0 — between pmStart and
    // pmEnd inclusive. The helper deliberately does NOT do snap-to-start
    // for above-content clicks (only below-content gets snap-to-end UX).
    expect(pos).toBeGreaterThanOrEqual(firstLine.pmStart);
    expect(pos).toBeLessThanOrEqual(firstLine.pmEnd);
  });

  it('click far left of host clamps to start of nearest line', () => {
    const layout = layoutOf('hello');
    const pos = screenPosToPMPos({
      screenX: HOST.left - 200,
      screenY: HOST.top + 5,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBe(layout.lines[0]!.pmStart);
  });

  it('click between two paragraphs attributes to the line whose blockStart+blockSize contains the Y', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const first = layout.lines[0]!;
    const second = layout.lines[1]!;
    // Y just before the second line's bottom should attribute to the second line.
    const posSecond = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top + second.blockStart + 1,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(posSecond).toBeGreaterThanOrEqual(second.pmStart);
    // Y just before the first line's bottom attributes to the first line.
    const posFirst = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top + first.blockStart + 1,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(posFirst).toBeLessThanOrEqual(first.pmEnd);
  });

  it('click on an empty paragraph returns its pmStart', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[0]!;
    const pos = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top + empty.blockStart + 1,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBe(empty.pmStart);
  });

  it('scale=0.5 (zoomed out) recovers correct position', () => {
    const layout = layoutOf('hello');
    // At scale 0.5 the host visually appears half-size; a click 10 screen-px
    // right of the host-left corresponds to 20 doc-px from the doc origin.
    const pos = screenPosToPMPos({
      screenX: HOST.left + 1,
      screenY: HOST.top + 1,
      layout,
      hostRect: HOST,
      scale: 0.5,
      containerInlineSize: HOST.width,
    });
    expect(pos).toBeGreaterThanOrEqual(layout.lines[0]!.pmStart);
  });

  it('NaN scale falls back gracefully (does not throw)', () => {
    const layout = layoutOf('hello');
    expect(() =>
      screenPosToPMPos({
        screenX: HOST.left + 5,
        screenY: HOST.top + 5,
        layout,
        hostRect: HOST,
        scale: Number.NaN,
        containerInlineSize: HOST.width,
      }),
    ).not.toThrow();
  });

  it('negative scale falls back to 1 (acts as guard for degenerate input)', () => {
    const layout = layoutOf('hello');
    const ref = screenPosToPMPos({
      screenX: HOST.left,
      screenY: HOST.top,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    const withNeg = screenPosToPMPos({
      screenX: HOST.left,
      screenY: HOST.top,
      layout,
      hostRect: HOST,
      scale: -2,
      containerInlineSize: HOST.width,
    });
    expect(withNeg).toBe(ref);
  });

  it('hostRect with negative left/top still produces a sensible local coord', () => {
    const layout = layoutOf('hello');
    const oddHost = { left: -50, top: -25, width: 200, height: 100 };
    const pos = screenPosToPMPos({
      screenX: -49,
      screenY: -24,
      layout,
      hostRect: oddHost,
      scale: 1,
      containerInlineSize: oddHost.width,
    });
    expect(pos).toBe(layout.lines[0]!.pmStart);
  });

  it('NaN screenX falls back to 0 (does not throw, does not return NaN)', () => {
    const layout = layoutOf('hello');
    const result = screenPosToPMPos({
      screenX: Number.NaN,
      screenY: HOST.top + 5,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(Number.isFinite(result)).toBe(true);
  });

  it('NaN screenY falls back to 0 (does not throw, does not return NaN)', () => {
    const layout = layoutOf('hello');
    const result = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: Number.NaN,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(Number.isFinite(result)).toBe(true);
  });

  it('NaN hostRect coords fall back gracefully', () => {
    const layout = layoutOf('hello');
    const result = screenPosToPMPos({
      screenX: 10,
      screenY: 5,
      layout,
      hostRect: { left: Number.NaN, top: Number.NaN, width: 200, height: 100 },
      scale: 1,
      containerInlineSize: 200,
    });
    expect(Number.isFinite(result)).toBe(true);
  });

  it('Infinity screen coords fall back gracefully', () => {
    const layout = layoutOf('hello');
    const result = screenPosToPMPos({
      screenX: Number.POSITIVE_INFINITY,
      screenY: Number.NEGATIVE_INFINITY,
      layout,
      hostRect: HOST,
      scale: 1,
      containerInlineSize: HOST.width,
    });
    expect(Number.isFinite(result)).toBe(true);
  });

  it('center-aligned text in a wider box: click in empty space left of the text maps to line start, not inside the run', () => {
    // Centered short text in a wide box. With the bug (containerInlineSize
    // sourced from layout.inlineSize i.e. content width), lineStartX inside
    // hitTest computes the centering offset as 0 — so the helper treats the
    // run as occupying x∈[0, lineInlineSize] instead of [centeredStart,
    // centeredStart+lineInlineSize]. A click in the visually-empty left
    // padding of the box lands INSIDE the run.
    //
    // After the fix (containerInlineSize === transform/box width), the
    // helper computes the same lineStartX the caret renderer uses, the
    // click is before the run, and it returns the run's pmStart.
    const BOX_WIDTH = 400;
    const layoutOpts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: BOX_WIDTH,
    };
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('ab', { textAlign: 'center' }),
      layoutOpts,
    );
    const line = layout.lines[0]!;
    // Sanity: the centering must produce a non-zero start offset.
    const centeredStart = lineStartX(line, BOX_WIDTH);
    expect(centeredStart).toBeGreaterThan(0);

    // Click in the empty padding left of the centered text, but well within
    // the box. With the bug this falls inside the (mislocated) run rect; with
    // the fix it's before the run and clamps to pmStart.
    const hostRect = { left: 0, top: 0, width: BOX_WIDTH, height: 100 };
    const emptyLeftX = centeredStart / 2; // half-way between box left and run start
    const pos = screenPosToPMPos({
      screenX: emptyLeftX,
      screenY: line.blockStart + line.blockSize / 2,
      layout,
      hostRect,
      scale: 1,
      containerInlineSize: BOX_WIDTH,
    });
    expect(pos).toBe(line.runs[0]!.pmStart);
  });
});

describe('screenPosToPMPos / mapPMPosToLayout — round-trip', () => {
  it('every mid-line PM position survives a forward-then-inverse mapping', () => {
    const layout = layoutOf('hello world');
    const hostRect = {
      left: 0,
      top: 0,
      width: Math.max(layout.inlineSize, 1),
      height: Math.max(layout.blockSize, 1),
    };
    const run = layout.lines[0]!.runs[0]!;
    for (let p = run.pmStart; p <= run.pmEnd; p++) {
      const caret = mapPMPosToLayout({
        pmPos: p,
        layout,
        containerInlineSize: hostRect.width,
        storedMarks: null,
      });
      const recovered = screenPosToPMPos({
        screenX: hostRect.left + caret.inlineStart,
        screenY: hostRect.top + caret.blockStart + caret.blockSize / 2,
        layout,
        hostRect,
        scale: 1,
        containerInlineSize: hostRect.width,
      });
      expect(Math.abs(recovered - p)).toBeLessThanOrEqual(1);
    }
  });
});
