import { describe, expect, it, vi } from 'vitest';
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
  RESIZE_CURSOR_STEP_DEG,
  resizeCursorKeyword,
} from '../../../src/interactions/cursors/arrowPairGlyph';
import {
  resizeArtworkSvg,
  rotateArtworkSvg,
} from '../../../src/interactions/cursors/cursorArtwork';
import { rotateCursorAngleRad } from '../../../src/interactions/cursors/rotateCursor';
import { rotatedScreenCorners } from '../../../src/rendering/helpers/selectionGeometry';

const deg = (angle: number) => (angle * Math.PI) / 180;

function readCursor(value: string) {
  const match =
    /^image-set\(url\("data:image\/svg\+xml,([^"]+)"\) 2x\) (\d+) (\d+), ([a-z-]+)$/.exec(
      value,
    );
  if (!match) throw new Error(`Invalid CSS cursor: ${value}`);
  const svg = decodeURIComponent(match[1]!);
  return {
    svg,
    hotspot: [Number(match[2]), Number(match[3])],
    fallback: match[4],
  };
}

function parseSvg(svg: string): Document {
  return new DOMParser().parseFromString(svg, 'image/svg+xml');
}

function expectNativeOutline(document: Document) {
  // CoreSVG ignores paint-order, so the white outline and black fill must
  // be two ordered references to one unpainted path.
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
}

describe('cursor artwork', () => {
  it('encodes the source SVG at 2x while preserving the CSS hotspot and fallback', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path fill="#123456" d="M0 0h24v24H0z"/></svg>';
    const encoded = encodeURIComponent(
      svg.replace('width="24" height="24"', 'width="48" height="48"'),
    );
    expect(svgCursorValue(svg, { x: 4, y: 7 }, 'crosshair')).toBe(
      `image-set(url("data:image/svg+xml,${encoded}") 2x) 4 7, crosshair`,
    );
  });

  it('keeps the physical sizes, logical hotspots and native outlines of shipped static artwork', () => {
    for (const [cursor, width, height, hotspot, fallback] of [
      [MAIN_CURSOR, 38, 38, 3, 'default'],
      [ENDPOINT_CURSOR, 44, 44, 11, 'move'],
      [DUPLICATE_CURSOR, 54, 44, 3, 'default'],
    ] as const) {
      const actual = readCursor(cursor);
      expect(actual.hotspot).toEqual([hotspot, hotspot]);
      expect(actual.fallback).toBe(fallback);
      expect(actual.svg).toContain(`width="${width}" height="${height}"`);
      expectNativeOutline(parseSvg(actual.svg));
    }
    const creation = readCursor(CREATION_CURSOR);
    expect(creation.hotspot).toEqual([9, 9]);
    expect(creation.fallback).toBe('crosshair');
    expect(creation.svg).toContain('width="36" height="36"');
  });

  it('matches each resize image axis to its fallback and keeps both painted arrow heads', () => {
    for (const [angle, keyword] of [
      [0, 'ew-resize'],
      [45, 'nwse-resize'],
      [90, 'ns-resize'],
      [135, 'nesw-resize'],
    ] as const) {
      const actual = readCursor(resizeCursorValue(deg(angle)));
      expect(resizeCursorKeyword(deg(angle))).toBe(keyword);
      expect(actual.fallback).toBe(keyword);
      expect(actual.hotspot).toEqual([11, 11]);
      expect(actual.svg).toContain('width="44" height="44"');
      expect(actual.svg).toContain(`transform="rotate(${angle} 20 20)"`);
      if (angle === 0) {
        const document = parseSvg(actual.svg);
        expectNativeOutline(document);
        expect(
          document
            .querySelector('path')
            ?.getAttribute('d')
            ?.match(/[Mm](?=[\d-])/g),
        ).toHaveLength(2);
      }
    }
  });

  it('uses one cached resize image per quantized axis and falls back on invalid angles', () => {
    const step = RESIZE_CURSOR_STEP_DEG;
    expect(resizeCursorValue(deg(step * 0.2))).toBe(
      resizeCursorValue(deg(step * 0.4)),
    );
    expect(resizeCursorValue(0)).not.toBe(resizeCursorValue(deg(step)));
    for (const angle of [0, 17, 45, 63, 90, 128, 174]) {
      const cursor = resizeCursorValue(deg(angle));
      expect(resizeCursorValue(deg(angle + 180))).toBe(cursor);
      expect(resizeCursorValue(deg(angle - 180))).toBe(cursor);
    }
    for (const invalid of [NaN, Infinity, -Infinity]) {
      expect(resizeCursorValue(invalid)).toBe(resizeCursorValue(0));
    }
    const seen = new Set<string>();
    for (let angle = 0; angle < 180; angle += step) {
      seen.add(resizeCursorValue(deg(angle)));
    }
    expect(seen.size).toBe(180 / step);

    const encode = vi.spyOn(globalThis, 'encodeURIComponent');
    try {
      const cached = resizeCursorValue(deg(65));
      for (let call = 0; call < 20; call++) {
        expect(resizeCursorValue(deg(65))).toBe(cached);
      }
      expect(encode).not.toHaveBeenCalled();
    } finally {
      encode.mockRestore();
    }
  });

  it('points the rotate cursor outward from every transformed corner', () => {
    for (const rotation of [0, 40, 90, -25, 180]) {
      const corners = rotatedScreenCorners({
        x: 0,
        y: 0,
        w: 100,
        h: 80,
        rotation,
        skew: 0,
      });
      for (const [position, offset] of [
        ['nw', -45],
        ['ne', 45],
        ['se', 135],
        ['sw', -135],
      ] as const) {
        const angle = rotateCursorAngleRad(position, corners);
        const actual = ((((angle * 180) / Math.PI) % 360) + 360) % 360;
        expect(actual).toBeCloseTo(
          (((rotation + offset) % 360) + 360) % 360,
          6,
        );
      }
    }
  });

  it('keeps opposing rotate images distinct and turns the artwork inside its square CSS cursor', () => {
    expect(rotateCursorValue(0)).not.toBe(rotateCursorValue(Math.PI));
    expect(rotateCursorValue(0)).toBe(rotateCursorValue(2 * Math.PI));
    const actual = readCursor(rotateCursorValue(Math.PI / 2));
    expect(actual.hotspot).toEqual([14, 14]);
    expect(actual.fallback).toBe('alias');
    expect(actual.svg).toContain('width="56" height="56"');
    expect(actual.svg).toContain('rotate(90 276.5 80.5)');
    expectNativeOutline(parseSvg(readCursor(rotateCursorValue(0)).svg));
  });

  it('rotates both native shadow offsets while leaving each filter outside its rotated artwork', () => {
    for (const [artwork, offsets] of [
      [
        resizeArtworkSvg,
        [
          [1.1, 1.7],
          [-1.7, 1.1],
          [-1.1, -1.7],
          [1.7, -1.1],
        ],
      ],
      [
        rotateArtworkSvg,
        [
          [15, 22],
          [-22, 15],
          [-15, -22],
          [22, -15],
        ],
      ],
    ] as const) {
      const documents = new Map(
        [0, 45, 90, 135, 180, 270].map((angle) => [
          angle,
          parseSvg(artwork(deg(angle))),
        ]),
      );
      for (const [index, [dx, dy]] of offsets.entries()) {
        const shadow = documents.get(index * 90)!.querySelector('feDropShadow');
        expect(Number(shadow?.getAttribute('dx'))).toBeCloseTo(dx, 4);
        expect(Number(shadow?.getAttribute('dy'))).toBeCloseTo(dy, 4);
      }
      for (const angle of [0, 45, 90, 135]) {
        const document = documents.get(angle)!;
        const rotated = document.querySelector('[transform]');
        const filter = document.querySelector('[filter]');
        expect(rotated).not.toBeNull();
        expect(filter?.contains(rotated!)).toBe(true);
        expect(rotated?.hasAttribute('filter')).toBe(false);
        expect(rotated?.querySelector('[filter]')).toBeNull();
        expect(document.querySelector('feDropShadow')).not.toBeNull();
      }
    }
  });
});
