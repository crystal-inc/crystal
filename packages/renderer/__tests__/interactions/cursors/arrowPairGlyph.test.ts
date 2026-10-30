import { describe, expect, it, vi } from 'vitest';
import {
  RESIZE_CURSOR_BOX_PX,
  RESIZE_CURSOR_STEP_DEG,
  resizeCursorKeyword,
  resizeCursorValue,
} from '../../../src/interactions/cursors/arrowPairGlyph';

function svgOf(cursor: string): string {
  const match = /url\("data:image\/svg\+xml,([^"]*)"\)/.exec(cursor);
  if (!match?.[1]) throw new Error(`not a data-URI cursor: ${cursor}`);
  return decodeURIComponent(match[1]);
}

const deg = (d: number) => (d * Math.PI) / 180;

describe('resizeCursorValue', () => {
  it('uses a centered screen-pixel hotspot and a resize fallback', () => {
    const value = resizeCursorValue(0);
    const half = RESIZE_CURSOR_BOX_PX / 2;
    expect(value).toMatch(
      /^image-set\(url\("data:image\/svg\+xml,.+"\) 2x\) \d+ \d+, [a-z-]+resize$/,
    );
    expect(value).toContain(`") 2x) ${half} ${half},`);
    expect(svgOf(value)).toContain(
      `width="${RESIZE_CURSOR_BOX_PX * 2}" height="${RESIZE_CURSOR_BOX_PX * 2}"`,
    );
  });

  it('uses the supplied black shape and white outline for both arrow heads', () => {
    const svg = svgOf(resizeCursorValue(0));
    const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const path = document.querySelector('path');
    expect(document.querySelector('use[fill="#000000"]')).not.toBeNull();
    expect(document.querySelector('use[stroke="#FFFFFF"]')).not.toBeNull();
    expect(path?.getAttribute('d')?.match(/[Mm](?=[\d-])/g)).toHaveLength(2);
  });

  it(`quantises to ${RESIZE_CURSOR_STEP_DEG}°`, () => {
    const step = RESIZE_CURSOR_STEP_DEG;
    expect(resizeCursorValue(deg(step * 0.2))).toBe(
      resizeCursorValue(deg(step * 0.4)),
    );
    expect(resizeCursorValue(deg(0))).not.toBe(resizeCursorValue(deg(step)));
  });

  it('treats opposite directions as one axis', () => {
    for (const d of [0, 17, 45, 63, 90, 128, 174]) {
      expect(resizeCursorValue(deg(d + 180))).toBe(resizeCursorValue(deg(d)));
      expect(resizeCursorValue(deg(d - 180))).toBe(resizeCursorValue(deg(d)));
    }
  });

  it('builds each angle once', () => {
    const encode = vi.spyOn(globalThis, 'encodeURIComponent');
    try {
      resizeCursorValue(deg(65));
      encode.mockClear();
      for (let i = 0; i < 20; i += 1) resizeCursorValue(deg(65));
      expect(encode).not.toHaveBeenCalled();
    } finally {
      encode.mockRestore();
    }
  });

  it('survives a non-finite angle instead of emitting a broken URI', () => {
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -Number.POSITIVE_INFINITY,
    ]) {
      expect(() => resizeCursorValue(bad)).not.toThrow();
      expect(svgOf(resizeCursorValue(bad))).toContain('<svg');
    }
  });

  it('rotates the artwork in the same direction as its fallback', () => {
    for (const [angle, keyword] of [
      [0, 'ew-resize'],
      [45, 'nwse-resize'],
      [90, 'ns-resize'],
      [135, 'nesw-resize'],
    ] as const) {
      expect(resizeCursorKeyword(deg(angle))).toBe(keyword);
      expect(svgOf(resizeCursorValue(deg(angle)))).toContain(
        `transform="rotate(${angle} 20 20)"`,
      );
    }
  });

  it('emits one distinct drawing per cached angle', () => {
    const seen = new Set<string>();
    for (let d = 0; d < 180; d += RESIZE_CURSOR_STEP_DEG) {
      seen.add(resizeCursorValue(deg(d)));
    }
    expect(seen.size).toBe(180 / RESIZE_CURSOR_STEP_DEG);
  });
});
