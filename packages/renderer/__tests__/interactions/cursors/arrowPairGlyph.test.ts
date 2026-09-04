import { describe, expect, it, vi } from 'vitest';
import {
  RESIZE_CURSOR_BOX_PX,
  RESIZE_CURSOR_STEP_DEG,
  resizeCursorKeyword,
  resizeCursorValue,
} from '../../../src/interactions/cursors/arrowPairGlyph';

/**
 * The drawing the pointer wears over a resize handle.
 *
 * It is the macOS resize pair — two solid triangles facing away from each other
 * across a gap — measured off the system's own vector artwork and turned to the
 * angle the handle actually pulls at. These pin the parts a caller depends on:
 * that it IS a cursor value, that turning it is cheap, and that it never grows
 * past the box it is declared in.
 */

/** The `<svg …>` markup back out of the `url("data:…")` the module returns. */
function svgOf(cursor: string): string {
  const match = /url\("data:image\/svg\+xml,([^"]*)"\)/.exec(cursor);
  if (!match?.[1]) throw new Error(`not a data-URI cursor: ${cursor}`);
  return decodeURIComponent(match[1]);
}

const deg = (d: number) => (d * Math.PI) / 180;

describe('resizeCursorValue', () => {
  it('is a data-URI cursor, hotspotted at the centre, with a keyword to fall back on', () => {
    const value = resizeCursorValue(0);
    const half = RESIZE_CURSOR_BOX_PX / 2;
    expect(value).toMatch(/^url\("data:image\/svg\+xml,.+"\) \d+ \d+, [a-z-]+resize$/);
    expect(value).toContain(`") ${half} ${half},`);
  });

  it('draws the decided glyph — no halo, no shadow', () => {
    const svg = svgOf(resizeCursorValue(deg(30)));
    // A halo would be a white stroke under the ink; a shadow would be a filter.
    expect(svg).not.toMatch(/#fff|white/i);
    expect(svg).not.toContain('filter');
    expect(svg).not.toContain('feDropShadow');
  });

  it('draws two separate triangles rather than one connected arrow', () => {
    const svg = svgOf(resizeCursorValue(0));
    // Two closed subpaths, and no path that spans the gap between them.
    expect(svg.match(/ d="/g)).toHaveLength(2);
    expect(svg.match(/Z/g)).toHaveLength(2);
  });

  it(`quantises to ${RESIZE_CURSOR_STEP_DEG}°`, () => {
    const step = RESIZE_CURSOR_STEP_DEG;
    // Inside one step: the same cursor. Across a step boundary: a different one.
    expect(resizeCursorValue(deg(step * 0.2))).toBe(resizeCursorValue(deg(step * 0.4)));
    expect(resizeCursorValue(deg(0))).not.toBe(resizeCursorValue(deg(step)));
  });

  it('treats opposite directions as one axis — the pair is symmetric', () => {
    for (const d of [0, 17, 45, 63, 90, 128, 174]) {
      expect(resizeCursorValue(deg(d + 180))).toBe(resizeCursorValue(deg(d)));
      expect(resizeCursorValue(deg(d - 180))).toBe(resizeCursorValue(deg(d)));
    }
  });

  it('builds each angle once — a repeated angle does no work at all', () => {
    // Comparing the two results would prove nothing: `toBe` IS `Object.is`, and
    // on strings that is value equality, so deleting the cache outright would
    // still pass. The cache is only observable as WORK NOT DONE, so count it.
    const encode = vi.spyOn(globalThis, 'encodeURIComponent');
    try {
      // Not "the first call encodes": every angle may already be cached by an
      // earlier case in this file, and asserting otherwise made this test depend
      // on the order they run in. What holds unconditionally is that once an
      // angle has been asked for, asking again does nothing.
      resizeCursorValue(deg(65));
      encode.mockClear();
      for (let i = 0; i < 20; i += 1) resizeCursorValue(deg(65));
      expect(encode).not.toHaveBeenCalled();

      // …and the spy is on the function that would have been called, so the
      // assertion above is a measurement rather than a tautology.
      encodeURIComponent('proof');
      expect(encode).toHaveBeenCalledTimes(1);
    } finally {
      encode.mockRestore();
    }
  });

  it('survives a non-finite angle instead of emitting a broken URI', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -Number.POSITIVE_INFINITY]) {
      expect(() => resizeCursorValue(bad)).not.toThrow();
      expect(svgOf(resizeCursorValue(bad))).toContain('<svg');
    }
  });

  it('stays the measured size, and inside its box, at every angle', () => {
    // Measured from the macOS artwork: the tip reaches 8.8 pt from the hotspot,
    // and the ink stroke that rounds the corners adds half its width past that.
    // Since the glyph turns, that radius bounds it in EVERY direction — so this
    // pins both "never clipped" and "not silently resized", where a bare
    // 0 < x < 24 would have let a glyph 2.5× too big through.
    const half = RESIZE_CURSOR_BOX_PX / 2;
    const reach = 8.8 - 0.5; // authored tip, before the stroke puts the 0.5 back
    let widest = 0;

    for (let d = 0; d < 180; d += RESIZE_CURSOR_STEP_DEG) {
      const svg = svgOf(resizeCursorValue(deg(d)));
      const points = [...svg.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)];
      // Two triangles, three points each.
      expect(points).toHaveLength(6);
      for (const [, xs, ys] of points) {
        const dx = Number(xs) - half;
        const dy = Number(ys) - half;
        widest = Math.max(widest, Math.hypot(dx, dy));
      }
    }

    // Within rounding of the authored tip, and comfortably inside the box once
    // the stroke and its round join are added back.
    expect(widest).toBeCloseTo(reach, 2);
    expect(widest + 0.5).toBeLessThan(half);
  });

  it('draws the way its own fallback keyword points', () => {
    // The one place a sign error hides. The drawing rotates in screen space (y
    // down) and the keyword is chosen by octant; if either flipped, the glyph
    // and the cursor it degrades to would lie on mirrored diagonals and every
    // test above would still pass. Read the arm's tip out of the path and check
    // it lands in the quadrant the keyword names.
    const armTip = (angleDeg: number) => {
      const svg = svgOf(resizeCursorValue(deg(angleDeg)));
      // Each path is `M base L tip L base Z`; take the first path's tip.
      const tip = /d="M[\d.\s]+L\s*([\d.]+)\s+([\d.]+)/.exec(svg);
      if (!tip) throw new Error(`no tip in ${svg}`);
      const half = RESIZE_CURSOR_BOX_PX / 2;
      return { dx: Number(tip[1]) - half, dy: Number(tip[2]) - half };
    };

    // 45° in screen space runs top-left to bottom-right, which is `nwse`.
    expect(resizeCursorKeyword(deg(45))).toBe('nwse-resize');
    const nwse = armTip(45);
    expect(Math.sign(nwse.dx)).toBe(Math.sign(nwse.dy));

    // 135° runs bottom-left to top-right, which is `nesw`.
    expect(resizeCursorKeyword(deg(135))).toBe('nesw-resize');
    const nesw = armTip(135);
    expect(Math.sign(nesw.dx)).not.toBe(Math.sign(nesw.dy));

    // And the axis-aligned pair, which no diagonal mix-up could satisfy too.
    expect(Math.abs(armTip(0).dy)).toBeLessThan(0.01);
    expect(Math.abs(armTip(90).dx)).toBeLessThan(0.01);
  });

  it('turns: the same glyph at two different angles is two different drawings', () => {
    const seen = new Set<string>();
    for (let d = 0; d < 180; d += RESIZE_CURSOR_STEP_DEG) seen.add(resizeCursorValue(deg(d)));
    expect(seen.size).toBe(180 / RESIZE_CURSOR_STEP_DEG);
  });
});
