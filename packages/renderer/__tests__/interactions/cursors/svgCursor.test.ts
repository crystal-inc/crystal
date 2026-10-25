import { describe, expect, it } from 'vitest';
import {
  CREATION_CURSOR,
  DUPLICATE_CURSOR,
  MAIN_CURSOR,
  ENDPOINT_CURSOR,
  resizeCursorValue,
  rotateCursorValue,
  svgCursorValue,
} from '../../../src/interactions/cursors';
import {
  resizeArtworkSvg,
  rotateArtworkSvg,
} from '../../../src/interactions/cursors/cursorArtwork';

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

  it('provides 2x artwork for static cursors', () => {
    for (const [cursor, size, hotspot, fallback] of [
      [MAIN_CURSOR, 38, 3, 'default'],
      [CREATION_CURSOR, 36, 9, 'crosshair'],
      [ENDPOINT_CURSOR, 44, 11, 'move'],
    ] as const) {
      const encoded =
        /^image-set\(url\("data:image\/svg\+xml,([^"]+)"\) 2x\) (\d+) (\d+), ([a-z]+)$/.exec(
          cursor,
        );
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

  it('keeps the duplicate cursor at its logical size with the main arrow hotspot', () => {
    const encoded =
      /^image-set\(url\("data:image\/svg\+xml,([^"]+)"\) 2x\) 3 3, default$/.exec(
        DUPLICATE_CURSOR,
      );
    expect(encoded).not.toBeNull();
    expect(decodeURIComponent(encoded![1]!)).toContain(
      'width="54" height="44"',
    );
  });
});

describe('resize artwork', () => {
  it('rotates the supplied SVG around the center of its viewBox', () => {
    const svg = resizeArtworkSvg(Math.PI / 2);
    expect(svg).toContain('transform="rotate(90 20 20)"');
    expect(svg).toContain('<path');
  });
});

describe('rotating cursor shadows', () => {
  it.each([
    {
      name: 'resize',
      artwork: resizeArtworkSvg,
      offsets: [
        [1.1, 1.7],
        [-1.7, 1.1],
        [-1.1, -1.7],
        [1.7, -1.1],
      ],
    },
    {
      name: 'rotate',
      artwork: rotateArtworkSvg,
      offsets: [
        [15, 22],
        [-22, 15],
        [-15, -22],
        [22, -15],
      ],
    },
  ])(
    'turns the $name shadow offset together with the cursor',
    ({ artwork, offsets }) => {
      for (const [index, expected] of offsets.entries()) {
        const document = new DOMParser().parseFromString(
          artwork((index * Math.PI) / 2),
          'image/svg+xml',
        );
        const shadow = document.querySelector('feDropShadow');
        expect(Number(shadow?.getAttribute('dx'))).toBeCloseTo(expected[0]!, 4);
        expect(Number(shadow?.getAttribute('dy'))).toBeCloseTo(expected[1]!, 4);
      }
    },
  );

  it.each([
    { name: 'resize', artwork: resizeArtworkSvg },
    { name: 'rotate', artwork: rotateArtworkSvg },
  ])(
    'keeps the $name shadow outside the rotated artwork for native SVG rendering',
    ({ artwork }) => {
      for (const degrees of [0, 45, 90, 135]) {
        const svg = artwork((degrees * Math.PI) / 180);
        const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const rotated = document.querySelector('[transform]');
        const shadow = document.querySelector('[filter]');
        expect(rotated).not.toBeNull();
        expect(shadow).not.toBeNull();
        expect(shadow!.contains(rotated)).toBe(true);
        expect(rotated!.hasAttribute('filter')).toBe(false);
        expect(rotated!.querySelector('[filter]')).toBeNull();
        expect(document.querySelector('feDropShadow')).not.toBeNull();
      }
    },
  );
});

// CoreSVG does not honor paint-order when AppKit renders the native cursor.
describe('native cursor outlines', () => {
  it.each([
    { name: 'main', cursor: MAIN_CURSOR },
    { name: 'endpoint', cursor: ENDPOINT_CURSOR },
    { name: 'duplicate', cursor: DUPLICATE_CURSOR },
    {
      name: 'resize',
      cursor: resizeCursorValue(0),
    },
    {
      name: 'rotate',
      cursor: rotateCursorValue(0),
    },
  ])('paints the $name black fill after its white outline', ({ cursor }) => {
    const encoded = /url\("data:image\/svg\+xml,([^"]+)"\)/.exec(cursor);
    const document = new DOMParser().parseFromString(
      decodeURIComponent(encoded![1]!),
      'image/svg+xml',
    );
    const outline = document.querySelector('use[stroke="#FFFFFF"]');
    const fill = outline?.nextElementSibling;
    expect(outline).not.toBeNull();
    expect(outline?.getAttribute('fill')).toBe('none');
    expect(fill?.getAttribute('fill')).toBe('#000000');
    expect(fill?.getAttribute('href')).toBe(outline?.getAttribute('href'));
    const shape = document.querySelector(outline!.getAttribute('href')!);
    expect(shape?.tagName).toBe('path');
    expect(shape?.hasAttribute('fill')).toBe(false);
    expect(shape?.hasAttribute('stroke')).toBe(false);
  });
});
