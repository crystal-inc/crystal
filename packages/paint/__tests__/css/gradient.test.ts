import { describe, expect, it } from 'vitest';
import {
  cssDegreesFromModelAngle,
  modelAngleFromCssDegrees,
} from '../../src/gradientAngle';
import {
  parseCssGradient,
  printCssGradient,
  type CssGradientOptions,
} from '../../src/css';
import type {
  GradientPaint,
  LinearGradientPaint,
  RadialGradientPaint,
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

/**
 * Ramp position render-core paints at local pixel `(px, py)` of a `w`×`h`
 * box for an untransformed linear gradient, following
 * `render-core/src/render/paints/shaders.rs` `linear_shader`'s axis-aligned
 * angle path: the line between `((0.5 ∓ cos/2)·w, (0.5 ∓ sin/2)·h)`. Skia
 * clamps the result to 0–1.
 */
function renderedAt(
  paint: LinearGradientPaint,
  w: number,
  h: number,
  px: number,
  py: number,
): number {
  const rad = (paint.angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const start = { x: (0.5 - cos * 0.5) * w, y: (0.5 - sin * 0.5) * h };
  const end = { x: (0.5 + cos * 0.5) * w, y: (0.5 + sin * 0.5) * h };
  const [dx, dy] = [end.x - start.x, end.y - start.y];
  const t = ((px - start.x) * dx + (py - start.y) * dy) / (dx * dx + dy * dy);
  return Math.min(1, Math.max(0, t));
}

/**
 * What the inspector's Angle field does to a linear gradient: it shows
 * `paint.angle` in CSS degrees and writes the typed CSS degrees back as the
 * model angle, leaving everything else alone
 * (`ui-kit/src/color/GradientPanel.tsx`).
 */
const inspectorAngle = (paint: LinearGradientPaint) =>
  Math.round(cssDegreesFromModelAngle('linear-gradient', paint.angle));
const inspectorSetAngle = (
  paint: LinearGradientPaint,
  degrees: number,
): LinearGradientPaint => ({
  ...paint,
  angle: modelAngleFromCssDegrees('linear-gradient', degrees),
});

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
    ['linear-gradient(to top, red, blue)', 270],
    ['linear-gradient(to left, red, blue)', 180],
    ['linear-gradient(to bottom right, red, blue)', 45],
    ['linear-gradient(to left bottom, red, blue)', 135],
    ['linear-gradient(to top left, red, blue)', 225],
    ['linear-gradient(to right top, red, blue)', 315],
    ['linear-gradient(0deg, red, blue)', 270],
    ['linear-gradient(90deg, red, blue)', 0],
    ['linear-gradient(180deg, red, blue)', 90],
    ['linear-gradient(0.25turn, red, blue)', 0],
    ['linear-gradient(30deg, red, blue)', 300],
    ['linear-gradient(-90deg, red, blue)', 180],
    ['linear-gradient(450deg, red, blue)', 0],
  ])('%s is the model angle %d, with no transform', (text, angle) => {
    const paint = read(text) as LinearGradientPaint;
    expect(paint.angle).toBe(angle);
    expect('transform' in paint).toBe(false);
    expect(stopsOf(paint)).toEqual([
      [0, RED],
      [1, BLUE],
    ]);
  });

  it('90deg is to right and 180deg to bottom, as in CSS', () => {
    expect(read('linear-gradient(90deg, red, blue)')).toEqual(
      read('linear-gradient(to right, red, blue)'),
    );
    expect(read('linear-gradient(180deg, red, blue)')).toEqual(
      read('linear-gradient(red, blue)'),
    );
  });

  describe('agrees with the inspector', () => {
    it.each([0, 17, 45, 90, 135, 200, 270, 315, 359])(
      'the Angle field shows the number the text was written with: %d',
      (angle) => {
        const paint = read(
          `linear-gradient(${angle}deg, red, blue)`,
        ) as LinearGradientPaint;
        expect(inspectorAngle(paint)).toBe(angle);
      },
    );

    it.each([0, 17, 45, 90, 135, 200, 270, 315, 359])(
      'an angle typed into the inspector prints and reads back as itself: %d',
      (angle) => {
        const made = read('linear-gradient(red, blue)') as LinearGradientPaint;
        const edited = inspectorSetAngle(made, angle);
        const text = printCssGradient(edited);
        expect(text).not.toBeNull();
        const back = read(text!) as LinearGradientPaint;
        expect(back).toEqual(edited);
        expect(inspectorAngle(back)).toBe(angle);
      },
    );

    it('an agent-written oblique gradient can be rotated in the inspector', () => {
      const paint = read(
        'linear-gradient(30deg, red, blue)',
      ) as LinearGradientPaint;
      const rotated = inspectorSetAngle(paint, 60);
      expect(printCssGradient(rotated)).toBe(
        'linear-gradient(60deg, #ff0000, #0000ff)',
      );
    });
  });

  it('prints keyword angles as keywords and others in CSS degrees', () => {
    for (const [angle, head] of [
      [90, ''],
      [0, 'to right, '],
      [45, 'to bottom right, '],
      [135, 'to bottom left, '],
      [180, 'to left, '],
      [225, 'to top left, '],
      [270, 'to top, '],
      [315, 'to top right, '],
      [30, '120deg, '],
      [200.5, '290.5deg, '],
      [0.1, '90.1deg, '],
    ] as const) {
      const paint: LinearGradientPaint = {
        type: 'linear-gradient',
        angle,
        stops: read('linear-gradient(red, blue)').stops,
      };
      expect(printCssGradient(paint)).toBe(
        `linear-gradient(${head}#ff0000, #0000ff)`,
      );
    }
  });

  it('keeps JSON for a linear gradient that carries a transform', () => {
    const paint = read(
      'linear-gradient(45deg, red, blue)',
    ) as LinearGradientPaint;
    expect(
      printCssGradient({ ...paint, transform: [1, 0, 0, 0, 1, 0] }),
    ).toBeNull();
    expect(
      printCssGradient({ ...paint, transform: [1, 0.2, 0, 0, 1, 0] }),
    ).toBeNull();
  });

  it.each([
    ['right', [0, 0.5], [1, 0.5]],
    ['bottom', [0.5, 0], [0.5, 1]],
    ['left', [1, 0.5], [0, 0.5]],
    ['top', [0.5, 1], [0.5, 0]],
    ['bottom right', [0, 0], [1, 1]],
    ['bottom left', [1, 0], [0, 1]],
    ['top left', [1, 1], [0, 0]],
    ['top right', [0, 1], [1, 0]],
  ] as const)(
    'to %s runs toward that side on any box, through the renderer',
    (keyword, from, to) => {
      const paint = read(
        `linear-gradient(to ${keyword}, red, blue)`,
      ) as LinearGradientPaint;
      for (const [w, h] of BOXES) {
        expect(renderedAt(paint, w, h, from[0] * w, from[1] * h)).toBeCloseTo(
          0,
          9,
        );
        expect(renderedAt(paint, w, h, to[0] * w, to[1] * h)).toBeCloseTo(1, 9);
      }
    },
  );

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
    const paint = read(text) as RadialGradientPaint;
    expect(paint.center).toEqual(center);
    expect(paint.radius.x).toBeCloseTo(radius.x, 4);
    expect(paint.radius.y).toBeCloseTo(radius.y, 4);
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
    for (const [text, width] of [
      ['radial-gradient(circle 1e308px, red, blue)', 1e-300],
      ['radial-gradient(1e308px 50%, red, blue)', 1e-300],
    ] as const) {
      expect(
        parseCssGradient(text, { box: { width, height: 1 } }),
      ).toMatchObject({
        ok: false,
        errors: [
          {
            expected: 'numbers the model can hold',
            hint: 'a number is too large',
          },
        ],
      });
    }
  });

  it('keeps a small or large size exactly as written', () => {
    expect(read('radial-gradient(0.004% 50%, red, blue)')).toMatchObject({
      radius: { x: 0.00004, y: 0.5 },
    });
    expect(read('radial-gradient(1e308% 50%, red, blue)')).toMatchObject({
      radius: { x: 1e306, y: 0.5 },
    });
  });

  it('rejects a shape with a zero size, naming the size', () => {
    for (const spec of ['0% 50%', 'closest-side at 0% 50%']) {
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
