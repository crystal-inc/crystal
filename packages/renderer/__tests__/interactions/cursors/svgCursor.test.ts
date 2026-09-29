import { describe, expect, it } from 'vitest';
import {
  CREATION_CURSOR,
  MAIN_CURSOR,
  svgCursorValue,
} from '../../../src/interactions/cursors';
import { resizeArtworkSvg } from '../../../src/interactions/cursors/cursorArtwork';

describe('svgCursorValue', () => {
  it('uses a double-density image without changing its logical size or hotspot', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path fill="#123456" d="M0 0h24v24H0z"/></svg>';
    const value = svgCursorValue(svg, { x: 4, y: 7 }, 'crosshair');

    expect(value).toBe(
      `image-set(url("data:image/svg+xml,${encodeURIComponent(svg.replace('width="24" height="24"', 'width="48" height="48"'))}") 2x) 4 7, crosshair`,
    );
    expect(decodeURIComponent(value)).toContain('fill="#123456"');
  });

  it('provides 2x artwork for the main and creation cursors too', () => {
    for (const [cursor, size, hotspot, fallback] of [
      [MAIN_CURSOR, 38, 3, 'default'],
      [CREATION_CURSOR, 36, 9, 'crosshair'],
    ] as const) {
      const encoded = /^image-set\(url\("data:image\/svg\+xml,([^"]+)"\) 2x\) (\d+) (\d+), ([a-z]+)$/.exec(cursor);
      expect(encoded).not.toBeNull();
      expect(decodeURIComponent(encoded![1]!)).toContain(
        `width="${size}" height="${size}"`,
      );
      expect([Number(encoded![2]), Number(encoded![3]), encoded![4]]).toEqual([
        hotspot,
        hotspot,
        fallback,
      ]);
    }
  });
});

describe('resize artwork', () => {
  it('rotates the supplied SVG around the center of its viewBox', () => {
    const svg = resizeArtworkSvg(Math.PI / 2);
    expect(svg).toContain('transform="rotate(90 20 20)"');
    expect(svg).toContain('<path');
  });
});
