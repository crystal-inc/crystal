import { describe, expect, it } from 'vitest';
import {
  cssLinearTransform,
  parseCssGradient,
  printCssGradient,
  type CssGradientOptions,
} from '../../src/css';
import type {
  GradientPaint,
  GradientTransform,
  LinearGradientPaint,
} from '../../src/types/paint';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };

function read(text: string, options?: CssGradientOptions): GradientPaint {
  const result = parseCssGradient(text, options);
  if (!result.ok) throw new Error(`${text}: ${JSON.stringify(result.errors)}`);
  return result.value;
}

const stopsOf = (paint: GradientPaint) =>
  paint.stops.map((s) => [s.position, s.color]);

/** Position along the gradient line of a point in the normalised box. */
function lineAt(paint: LinearGradientPaint, x: number, y: number): number {
  const t: GradientTransform = paint.transform ?? [1, 0, 0, 0, 1, 0];
  if (paint.transform) return t[0] * x + t[1] * y + t[2];
  // The untransformed engine line: unit length through the centre at `angle`.
  const rad = (paint.angle * Math.PI) / 180;
  return 0.5 + Math.cos(rad) * (x - 0.5) + Math.sin(rad) * (y - 0.5);
}

type Matrix3 = readonly [number, number, number, number, number, number];

/** Inverse of an affine row-major 2×3 matrix (Skia `Matrix::invert`). */
function invert([a, b, c, d, e, f]: Matrix3): Matrix3 {
  const det = a * e - b * d;
  return [
    e / det,
    -b / det,
    (b * f - c * e) / det,
    -d / det,
    a / det,
    (c * d - a * f) / det,
  ];
}

const apply = ([a, b, c, d, e, f]: Matrix3, x: number, y: number) => ({
  x: a * x + b * y + c,
  y: d * x + e * y + f,
});

/**
 * Ramp position render-core paints at local pixel `(px, py)` of a `w`×`h`
 * box, following `render-core/src/render/paints/shaders.rs` `linear_shader`:
 * with a transform, the unit line (0,0)→(1,0) placed by the local matrix
 * `scale(w, h) · T⁻¹`; without one, the line between
 * `((0.5 ∓ cos/2)·w, (0.5 ∓ sin/2)·h)`. Skia clamps the result to 0–1.
 */
function renderedAt(
  paint: LinearGradientPaint,
  w: number,
  h: number,
  px: number,
  py: number,
): number {
  let t: number;
  if (paint.transform) {
    const [a, b, c, d, e, f] = invert(paint.transform);
    const local: Matrix3 = [a * w, b * w, c * w, d * h, e * h, f * h];
    t = apply(invert(local), px, py).x;
  } else {
    const rad = (paint.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
    const start = { x: (0.5 - cos * 0.5) * w, y: (0.5 - sin * 0.5) * h };
    const end = { x: (0.5 + cos * 0.5) * w, y: (0.5 + sin * 0.5) * h };
    const [dx, dy] = [end.x - start.x, end.y - start.y];
    t = ((px - start.x) * dx + (py - start.y) * dy) / (dx * dx + dy * dy);
  }
  return Math.min(1, Math.max(0, t));
}

/**
 * Ramp position CSS paints at `(px, py)` (CSS Images 3, linear gradients):
 * the line runs through the centre at `degrees` (0 = up, clockwise), and its
 * length `|w·sin| + |h·cos|` puts 0% and 100% through the corners.
 */
function cssAt(degrees: number, w: number, h: number, px: number, py: number) {
  const rad = (degrees * Math.PI) / 180;
  const [sin, cos] = [Math.sin(rad), Math.cos(rad)];
  const length = Math.abs(w * sin) + Math.abs(h * cos);
  const t = 0.5 + ((px - w / 2) * sin - (py - h / 2) * cos) / length;
  return Math.min(1, Math.max(0, t));
}

/** CSS's angle for `to <corner>`: perpendicular to the diagonal joining the other two corners. */
function cornerDegrees(corner: string, w: number, h: number): number {
  const right = corner.includes('right');
  const top = corner.includes('top');
  const deg = (Math.atan2(h, w) * 180) / Math.PI;
  if (top) return right ? deg : 360 - deg;
  return right ? 180 - deg : 180 + deg;
}

/** Largest gap between the two ramps over a grid of pixels in the box. */
function worstGap(
  paint: LinearGradientPaint,
  degrees: number,
  w: number,
  h: number,
): number {
  let worst = 0;
  for (let i = 0; i <= 10; i++) {
    for (let j = 0; j <= 10; j++) {
      const [px, py] = [(w * i) / 10, (h * j) / 10];
      const gap = Math.abs(
        renderedAt(paint, w, h, px, py) - cssAt(degrees, w, h, px, py),
      );
      worst = Math.max(worst, gap);
    }
  }
  return worst;
}

const BOXES = [
  [100, 100],
  [320, 80],
  [60, 240],
] as const;

describe('linear-gradient', () => {
  it.each([
    ['linear-gradient(red, blue)', 90],
    ['linear-gradient(to bottom, red, blue)', 90],
    ['linear-gradient(to right, red, blue)', 0],
    ['linear-gradient(90deg, red, blue)', 0],
    ['linear-gradient(0.25turn, red, blue)', 0],
    ['linear-gradient(to top, red, blue)', 270],
    ['linear-gradient(to left, red, blue)', 180],
    ['linear-gradient(-90deg, red, blue)', 180],
  ])('%s is an axis gradient at angle %d, with no transform', (text, angle) => {
    const paint = read(text) as LinearGradientPaint;
    expect(paint.angle).toBe(angle);
    expect(paint.transform).toBeUndefined();
    expect(stopsOf(paint)).toEqual([
      [0, RED],
      [1, BLUE],
    ]);
  });

  it('a corner keyword runs corner to corner, as CSS does on any box', () => {
    const paint = read('linear-gradient(to top right, red, blue)');
    expect(paint).toEqual(read('linear-gradient(45deg, red, blue)'));
    const line = paint as LinearGradientPaint;
    expect(line.angle).toBe(315);
    // 0% through the bottom-left corner, 100% through the top-right one, and
    // the 50% iso-line through the other two corners: in the normalised box
    // that is independent of the element's aspect ratio.
    expect(lineAt(line, 0, 1)).toBeCloseTo(0);
    expect(lineAt(line, 1, 0)).toBeCloseTo(1);
    expect(lineAt(line, 0, 0)).toBeCloseTo(0.5);
    expect(lineAt(line, 1, 1)).toBeCloseTo(0.5);
  });

  it('an oblique angle reaches the corners, which the untransformed line does not', () => {
    const paint = read(
      'linear-gradient(135deg, red, blue)',
    ) as LinearGradientPaint;
    expect(paint.transform).toEqual(cssLinearTransform(135));
    expect(lineAt(paint, 0, 0)).toBeCloseTo(0);
    expect(lineAt(paint, 1, 1)).toBeCloseTo(1);
    const untransformed = { ...paint, transform: undefined };
    expect(lineAt(untransformed, 0, 0)).toBeLessThan(0);
  });

  it('prints axis and CSS-shaped oblique gradients back exactly', () => {
    for (const text of [
      'linear-gradient(#ff0000, #0000ff)',
      'linear-gradient(90deg, #ff0000, #0000ff)',
      'linear-gradient(to top right, #ff0000, #0000ff)',
      'linear-gradient(200.5deg, #ff0000 10%, #0000ff 90%)',
    ]) {
      expect(printCssGradient(read(text))).toBe(text);
    }
  });

  it('prints a corner angle as its keyword, which says what the model draws', () => {
    for (const [degrees, corner] of [
      [45, 'top right'],
      [135, 'bottom right'],
      [225, 'bottom left'],
      [315, 'top left'],
    ] as const) {
      expect(
        printCssGradient(read(`linear-gradient(${degrees}deg, red, blue)`)),
      ).toBe(`linear-gradient(to ${corner}, #ff0000, #0000ff)`);
    }
  });

  it('keeps JSON for an oblique gradient without its CSS transform', () => {
    const paint = read(
      'linear-gradient(45deg, red, blue)',
    ) as LinearGradientPaint;
    expect(printCssGradient({ ...paint, transform: undefined })).toBeNull();
    expect(
      printCssGradient({ ...paint, transform: [1, 0.2, 0, 0, 1, 0] }),
    ).toBeNull();
  });

  describe('paints as CSS, through render-core’s shader math', () => {
    // Model precision is 4 decimals, so the transform is off by at most ~1e-4.
    const TOLERANCE = 1e-3;

    it.each(['top right', 'bottom right', 'bottom left', 'top left'])(
      'to %s on any box',
      (corner) => {
        const paint = read(
          `linear-gradient(to ${corner}, red, blue)`,
        ) as LinearGradientPaint;
        for (const [w, h] of BOXES) {
          const degrees = cornerDegrees(corner, w, h);
          expect(worstGap(paint, degrees, w, h)).toBeLessThan(TOLERANCE);
        }
      },
    );

    it.each([0, 90, 180, 270])('%ddeg on any box', (degrees) => {
      const paint = read(
        `linear-gradient(${degrees}deg, red, blue)`,
      ) as LinearGradientPaint;
      for (const [w, h] of BOXES)
        expect(worstGap(paint, degrees, w, h)).toBeLessThan(TOLERANCE);
    });

    it.each([45, 135, 30, 200.5, 315])('%ddeg on a square', (degrees) => {
      const paint = read(
        `linear-gradient(${degrees}deg, red, blue)`,
      ) as LinearGradientPaint;
      expect(worstGap(paint, degrees, 100, 100)).toBeLessThan(TOLERANCE);
      // Without its transform the engine line is too short to reach the corners.
      const bare = { ...paint, transform: undefined };
      expect(worstGap(bare, degrees, 100, 100)).toBeGreaterThan(0.05);
    });

    it('stretches other oblique angles with a non-square element', () => {
      const paint = read(
        'linear-gradient(30deg, red, blue)',
      ) as LinearGradientPaint;
      expect(worstGap(paint, 30, 320, 80)).toBeGreaterThan(0.05);
    });
  });

  it('replaces stops outside the line by the colour at its ends', () => {
    const paint = read('linear-gradient(90deg, red -50%, blue 150%)');
    expect(stopsOf(paint)).toEqual([
      [0, { r: 0.75, g: 0, b: 0.25, a: 1 }],
      [1, { r: 0.25, g: 0, b: 0.75, a: 1 }],
    ]);
  });
  it('keeps two stops when every stop lies beyond one end', () => {
    expect(stopsOf(read('linear-gradient(red -50%, blue -10%)'))).toEqual([
      [0, BLUE],
      [1, BLUE],
    ]);
    expect(stopsOf(read('linear-gradient(red 100%, blue 150%)'))).toEqual([
      [0, RED],
      [1, RED],
    ]);
    expect(
      stopsOf(read('conic-gradient(red -20deg, lime -10deg, blue 0deg)')),
    ).toEqual([
      [0, BLUE],
      [1, BLUE],
    ]);
  });
});

describe('stops', () => {
  it('resolves missing and decreasing positions as CSS does', () => {
    const paint = read(
      'linear-gradient(red, lime, blue 80%, white 40%, black)',
    );
    expect(paint.stops.map((s) => s.position)).toEqual([0, 0.4, 0.8, 0.8, 1]);
  });

  it('reads a two-position stop as a hard pair', () => {
    const paint = read('linear-gradient(red 0% 50%, blue 50% 100%)');
    expect(paint.stops.map((s) => s.position)).toEqual([0, 0.5, 0.5, 1]);
  });

  it('gives transparent stops their neighbour colour, like CSS premultiplied interpolation', () => {
    expect(stopsOf(read('linear-gradient(red, transparent)'))).toEqual([
      [0, RED],
      [1, { ...RED, a: 0 }],
    ]);
    expect(stopsOf(read('linear-gradient(red, transparent, blue)'))).toEqual([
      [0, RED],
      [0.5, { ...RED, a: 0 }],
      [0.5, { ...BLUE, a: 0 }],
      [1, BLUE],
    ]);
  });

  it('numbers stops deterministically, or as the caller asks', () => {
    expect(read('linear-gradient(red, blue)').stops.map((s) => s.id)).toEqual([
      's0',
      's1',
    ]);
    const ids = read('linear-gradient(red, blue)', {
      stopId: (i) => `node-f0-s${i}`,
    }).stops.map((s) => s.id);
    expect(ids).toEqual(['node-f0-s0', 'node-f0-s1']);
  });

  it('omits positions on print only when CSS would infer the same ones', () => {
    expect(
      printCssGradient(read('linear-gradient(red 0%, lime 50%, blue 100%)')),
    ).toBe('linear-gradient(#ff0000, #00ff00, #0000ff)');
    expect(printCssGradient(read('linear-gradient(red, lime 40%, blue)'))).toBe(
      'linear-gradient(#ff0000 0%, #00ff00 40%, #0000ff 100%)',
    );
  });
});

describe('radial-gradient', () => {
  it('reads ellipse percentages exactly', () => {
    const paint = read('radial-gradient(55% 90% at 85% 95%, red, blue)');
    expect(paint).toMatchObject({
      type: 'radial-gradient',
      center: { x: 0.85, y: 0.95 },
      radius: { x: 0.55, y: 0.9 },
    });
  });

  it.each([
    [
      'radial-gradient(red, blue)',
      { x: 0.7071, y: 0.7071 },
      { x: 0.5, y: 0.5 },
    ],
    [
      'radial-gradient(closest-side at 25% 40%, red, blue)',
      { x: 0.25, y: 0.4 },
      { x: 0.25, y: 0.4 },
    ],
    [
      'radial-gradient(ellipse farthest-side at left top, red, blue)',
      { x: 1, y: 1 },
      { x: 0, y: 0 },
    ],
    [
      'radial-gradient(closest-corner at 20% 30%, red, blue)',
      { x: 0.2828, y: 0.4243 },
      { x: 0.2, y: 0.3 },
    ],
  ])('%s sizes the ellipse in the normalised box', (text, radius, center) => {
    expect(read(text)).toMatchObject({ radius, center });
  });

  it('grows the shape to a stop past 100%', () => {
    const paint = read('radial-gradient(50% 50%, red, blue 200%)');
    expect(paint).toMatchObject({ radius: { x: 1, y: 1 } });
    expect(paint.stops.map((s) => s.position)).toEqual([0, 1]);
  });

  it('needs the element size for a circle', () => {
    const result = parseCssGradient('radial-gradient(circle 20px, red, blue)');
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          expected: expect.stringContaining(
            'closest-side',
          ) as unknown as string,
          got: 'circle 20px',
          at: 'argument 1',
          hint: 'a circle is sized in pixels; use ellipse percentages, e.g. 50% 50% at 50% 50%',
        },
      ],
    });
    const sized = read('radial-gradient(circle 20px at 50% 50%, red, blue)', {
      box: { width: 200, height: 100 },
    });
    expect(sized).toMatchObject({ radius: { x: 0.1, y: 0.2 } });
  });

  it('prints as ellipse percentages, leaving out a centred position', () => {
    expect(
      printCssGradient(read('radial-gradient(55% 90% at 85% 95%, red, blue)')),
    ).toBe('radial-gradient(55% 90% at 85% 95%, #ff0000, #0000ff)');
    expect(
      printCssGradient(read('radial-gradient(farthest-side, red, blue)')),
    ).toBe('radial-gradient(50% 50%, #ff0000, #0000ff)');
  });
});

describe('conic-gradient', () => {
  it('starts at 12 o’clock, turned by from, like the angular paint', () => {
    const paint = read(
      'conic-gradient(from 90deg at 25% 50%, red, blue 180deg, red)',
    );
    expect(paint).toMatchObject({
      type: 'angular-gradient',
      angle: 90,
      center: { x: 0.25, y: 0.5 },
    });
    expect(paint.stops.map((s) => s.position)).toEqual([0, 0.5, 1]);
    expect(printCssGradient(paint)).toBe(
      'conic-gradient(from 90deg at 25% 50%, #ff0000, #0000ff, #ff0000)',
    );
  });

  it('prints no head for a default conic', () => {
    expect(printCssGradient(read('conic-gradient(red, blue)'))).toBe(
      'conic-gradient(#ff0000, #0000ff)',
    );
  });
});

describe('diamond-gradient', () => {
  it('reads and prints in the radial shape', () => {
    const paint = read('diamond-gradient(40% 60% at 50% 25%, red, blue)');
    expect(paint).toMatchObject({
      type: 'diamond-gradient',
      center: { x: 0.5, y: 0.25 },
      radius: { x: 0.4, y: 0.6 },
    });
    expect(printCssGradient(paint)).toBe(
      'diamond-gradient(40% 60% at 50% 25%, #ff0000, #0000ff)',
    );
  });

  it('names its size', () => {
    const result = parseCssGradient('diamond-gradient(red, blue)');
    expect(result.ok).toBe(false);
  });
});

describe('diagnostics', () => {
  it('reports every bad argument at once, located', () => {
    expect(
      parseCssGradient('linear-gradient(45, red, 10px, blue 20px)'),
    ).toEqual({
      ok: false,
      errors: [
        {
          expected: '<angle> | to <side-or-corner>',
          got: '45',
          at: 'argument 1',
          hint: 'add a unit, e.g. 45deg',
        },
        { expected: '<color>', got: '10px', at: 'stop 2' },
        {
          expected: '<percentage>',
          got: '20px',
          at: 'stop 3',
          hint: 'stop positions are fractions of the gradient: use percentages',
        },
      ],
    });
  });

  it('names unsupported gradient kinds', () => {
    expect(
      parseCssGradient('repeating-linear-gradient(red, blue 10%)'),
    ).toMatchObject({
      ok: false,
      errors: [{ hint: 'repeating gradients are not supported' }],
    });
    expect(parseCssGradient('linear-gradient(red, 30%, blue)')).toMatchObject({
      ok: false,
      errors: [{ at: 'stop 2', hint: 'interpolation hints are not supported' }],
    });
  });

  it('needs two stops', () => {
    expect(parseCssGradient('linear-gradient(red)')).toEqual({
      ok: false,
      errors: [{ expected: 'at least two colour stops', got: 'red' }],
    });
  });

  it('reports a number that overflows the model instead of returning it', () => {
    for (const text of [
      'radial-gradient(1e308% 1e308%, red, blue)',
      'radial-gradient(50% 50%, red, blue 1e308%)',
      'conic-gradient(at 1e308% 0%, red, blue)',
    ]) {
      expect(parseCssGradient(text)).toEqual({
        ok: false,
        errors: [
          {
            expected: 'numbers the model can hold',
            got: text,
            hint: 'a number is too large',
          },
        ],
      });
    }
    expect(
      parseCssGradient('radial-gradient(circle 1e308px, red, blue)', {
        box: { width: 1e-300, height: 1 },
      }).ok,
    ).toBe(false);
  });

  it('rejects a shape whose size rounds to zero, naming the size', () => {
    for (const spec of ['0.004% 50%', 'closest-side at 0% 50%']) {
      expect(parseCssGradient(`radial-gradient(${spec}, red, blue)`)).toEqual({
        ok: false,
        errors: [
          {
            expected: 'a shape with a nonzero size',
            got: spec,
            at: 'argument 1',
          },
        ],
      });
    }
  });

  it('keeps JSON for gradients a free transform shapes', () => {
    const radial = read('radial-gradient(50% 50%, red, blue)');
    expect(
      printCssGradient({
        ...radial,
        transform: [1, 0, 0, 0, 1, 0],
      } as GradientPaint),
    ).toBeNull();
  });
});
