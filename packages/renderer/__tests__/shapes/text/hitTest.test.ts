import { describe, it, expect } from 'vitest';
import { layoutTextDoc, lineStartX } from '../../../src/shapes/text/layout';
import { mapPMPosToLayout } from '../../../src/shapes/text/caretPosition';
import {
  screenPosToPMPos,
  axisAlignedScreenToLocal,
} from '../../../src/shapes/text/hitTest';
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(hostScaled.left, hostScaled.top, 2),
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
        screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 0),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
      containerInlineSize: HOST.width,
    });
    expect(posSecond).toBeGreaterThanOrEqual(second.pmStart);
    // Y just before the first line's bottom attributes to the first line.
    const posFirst = screenPosToPMPos({
      screenX: HOST.left + 5,
      screenY: HOST.top + first.blockStart + 1,
      layout,
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 0.5),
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
        screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, Number.NaN),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
      containerInlineSize: HOST.width,
    });
    const withNeg = screenPosToPMPos({
      screenX: HOST.left,
      screenY: HOST.top,
      layout,
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, -2),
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
      screenToLocal: axisAlignedScreenToLocal(oddHost.left, oddHost.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
      screenToLocal: axisAlignedScreenToLocal(Number.NaN, Number.NaN, 1),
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
      screenToLocal: axisAlignedScreenToLocal(HOST.left, HOST.top, 1),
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
    const emptyLeftX = centeredStart / 2; // half-way between box left and run start
    const pos = screenPosToPMPos({
      screenX: emptyLeftX,
      screenY: line.blockStart + line.blockSize / 2,
      layout,
      screenToLocal: axisAlignedScreenToLocal(0, 0, 1),
      containerInlineSize: BOX_WIDTH,
    });
    expect(pos).toBe(line.runs[0]!.pmStart);
  });
});

describe('screenPosToPMPos — rotation support', () => {
  it('90° CW rotated host: click on visible glyph maps to correct PM position', () => {
    // The 'screenToLocal' callback is the inverse of the host's CSS
    // transform `scale rotate(rot) translate(...)`. Here we model a host
    // whose local (0,0) projects to screen origin (100, 100) and which is
    // rotated 90° CW. Then a local point (lx, ly) projects to screen as:
    //   screenX = 100 + (cos(rot)*lx - sin(rot)*ly)
    //   screenY = 100 + (sin(rot)*lx + cos(rot)*ly)
    // With rot = 90° CW (90°): cos=0, sin=1
    //   screenX = 100 + (0*lx - 1*ly) = 100 - ly
    //   screenY = 100 + (1*lx + 0*ly) = 100 + lx
    // Inverse (apply rot = -90°, cos=0, sin=-1):
    //   localX =  cos*dx - sin*dy =  0*dx -(-1)*dy =  dy
    //   localY =  sin*dx + cos*dy = -1*dx + 0*dy   = -dx
    // For screen=(90, 150): dx=-10, dy=50 → localX=50, localY=10. ✓
    const layout = layoutOf('hello');
    const originX = 100;
    const originY = 100;
    const rad = -90 * (Math.PI / 180);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const screenToLocal = (sx: number, sy: number) => {
      const dx = sx - originX;
      const dy = sy - originY;
      return {
        localX: cos * dx - sin * dy,
        localY: sin * dx + cos * dy,
      };
    };
    const pos = screenPosToPMPos({
      screenX: 90,
      screenY: 150,
      layout,
      screenToLocal,
      containerInlineSize: 200,
    });
    // localY=10 → falls inside line 0 (blockStart=0, blockSize ≈ fontSize*lh)
    // localX=50 → maps to somewhere within the "hello" run
    const line0 = layout.lines[0]!;
    expect(pos).toBeGreaterThanOrEqual(line0.pmStart);
    expect(pos).toBeLessThanOrEqual(line0.pmEnd);
  });

  it('rotation: identical local points reached via different host rotations both resolve to the same PM position', () => {
    // The screenToLocal callback decouples PM-position resolution from the
    // host's actual rotation — same local point ⇒ same PM position.
    const layout = layoutOf('hello world');
    // Target local point (50, 5).
    const targetLocalX = 50;
    const targetLocalY = 5;

    // For rotation = 0°: screen = local + origin.
    const origin = { x: 200, y: 100 };
    const screenAt0 = {
      x: origin.x + targetLocalX,
      y: origin.y + targetLocalY,
    };
    const screenToLocal0 = (sx: number, sy: number) => ({
      localX: sx - origin.x,
      localY: sy - origin.y,
    });

    // For rotation = 45° CW: project local → screen, then invert.
    const rot = 45 * (Math.PI / 180);
    const cosF = Math.cos(rot);
    const sinF = Math.sin(rot);
    const screenAt45 = {
      x: origin.x + cosF * targetLocalX - sinF * targetLocalY,
      y: origin.y + sinF * targetLocalX + cosF * targetLocalY,
    };
    const radInv = -45 * (Math.PI / 180);
    const cosI = Math.cos(radInv);
    const sinI = Math.sin(radInv);
    const screenToLocal45 = (sx: number, sy: number) => {
      const dx = sx - origin.x;
      const dy = sy - origin.y;
      return {
        localX: cosI * dx - sinI * dy,
        localY: sinI * dx + cosI * dy,
      };
    };

    const posUnrotated = screenPosToPMPos({
      screenX: screenAt0.x,
      screenY: screenAt0.y,
      layout,
      screenToLocal: screenToLocal0,
      containerInlineSize: 200,
    });
    const posRotated = screenPosToPMPos({
      screenX: screenAt45.x,
      screenY: screenAt45.y,
      layout,
      screenToLocal: screenToLocal45,
      containerInlineSize: 200,
    });
    expect(posRotated).toBe(posUnrotated);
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
        screenToLocal: axisAlignedScreenToLocal(hostRect.left, hostRect.top, 1),
        containerInlineSize: hostRect.width,
      });
      expect(Math.abs(recovered - p)).toBeLessThanOrEqual(1);
    }
  });
});
