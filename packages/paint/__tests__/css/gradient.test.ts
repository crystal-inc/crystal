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
      'linear-gradient(45deg, #ff0000, #0000ff)',
      'linear-gradient(200.5deg, #ff0000 10%, #0000ff 90%)',
    ]) {
      expect(printCssGradient(read(text))).toBe(text);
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

  it('replaces stops outside the line by the colour at its ends', () => {
    const paint = read('linear-gradient(90deg, red -50%, blue 150%)');
    expect(stopsOf(paint)).toEqual([
      [0, { r: 0.75, g: 0, b: 0.25, a: 1 }],
      [1, { r: 0.25, g: 0, b: 0.75, a: 1 }],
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
