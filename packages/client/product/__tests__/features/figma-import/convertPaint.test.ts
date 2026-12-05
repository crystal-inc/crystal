import { uniformValue } from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  convertFills,
  convertImageCropTile,
  convertImageFit,
  convertStrokes,
  hasImageFill,
} from '@/features/figma-import/convertPaint';

const black = { r: 0, g: 0, b: 0, a: 1 };
const red = { r: 1, g: 0, b: 0, a: 1 };
const blue = { r: 0, g: 0, b: 1, a: 1 };
const white = { r: 1, g: 1, b: 1, a: 1 };
const oneStop = [{ color: red, position: 0 }];
const twoStops = [...oneStop, { color: blue, position: 1 }];
const solid = { type: 'SOLID', color: black };

describe('Figma paint conversion', () => {
  it('retains the mixed layer order and default paint values while omitting unrepresented fills', () => {
    const push = vi.fn();
    const fills = convertFills(
      [
        { type: 'IMAGE', color: black },
        { type: 'SOLID', color: red, opacity: 0.8, visible: true },
        { type: 'EMOJI' },
        { type: 'SOLID', color: white },
        solid,
      ],
      push,
    );

    expect(
      fills.map(({ paint, opacity, visible }) => ({ paint, opacity, visible })),
    ).toEqual([
      { paint: { type: 'solid', color: red }, opacity: 0.8, visible: true },
      { paint: { type: 'solid', color: white }, opacity: 1, visible: true },
      { paint: { type: 'solid', color: black }, opacity: 1, visible: true },
    ]);
    expect(push).toHaveBeenCalledExactlyOnceWith(
      'Emoji fill',
      expect.any(String),
    );
    expect(convertFills(undefined)).toEqual([]);
  });

  it('preserves blend modes through real fills and warns only about the unknown mode', () => {
    const pairs = [
      ['NORMAL', 'normal'],
      ['PASS_THROUGH', 'normal'],
      [undefined, 'normal'],
      ['MULTIPLY', 'multiply'],
      ['SCREEN', 'screen'],
      ['OVERLAY', 'overlay'],
      ['COLOR_BURN', 'color-burn'],
      ['COLOR_DODGE', 'color-dodge'],
      ['SOFT_LIGHT', 'soft-light'],
      ['HARD_LIGHT', 'hard-light'],
      ['LUMINOSITY', 'luminosity'],
      ['LINEAR_DODGE', 'linear-dodge'],
      ['LINEAR_BURN', 'linear-burn'],
      ['SOME_FUTURE_MODE', 'normal'],
    ] as const;
    const source = pairs.map(([blendMode]) => ({ ...solid, blendMode }));
    const push = vi.fn();
    expect(
      convertFills(source, push).map(({ blendMode }) => blendMode),
    ).toEqual(pairs.map(([, expected]) => expected));
    expect(push).toHaveBeenCalledExactlyOnceWith(
      'Blend mode',
      expect.stringContaining('SOME_FUTURE_MODE'),
    );
    expect(convertFills(source.slice(-1))[0]?.blendMode).toBe('normal');
  });

  it('uses linear transform geometry before legacy rotation and preserves a nontrivial matrix', () => {
    const shear = {
      m00: 0.8,
      m01: 0.3,
      m02: 0.05,
      m10: -0.2,
      m11: 0.9,
      m12: 0.1,
    };
    const [regular, vertical, legacy, noMatrix, sheared] = convertFills([
      { type: 'GRADIENT_LINEAR', stops: twoStops, rotation: 90 },
      {
        type: 'GRADIENT_LINEAR',
        stops: twoStops,
        transform: { m00: 0, m01: 1, m02: 0, m10: 1, m11: 0, m12: 0 },
        rotation: 999,
      },
      { type: 'GRADIENT_LINEAR', stops: oneStop, rotation: 45 },
      { type: 'GRADIENT_LINEAR', stops: oneStop, rotation: 30 },
      { type: 'GRADIENT_LINEAR', stops: twoStops, transform: shear },
    ]).map(({ paint }) => paint);

    expect(regular).toMatchObject({
      type: 'linear-gradient',
      angle: 90,
      stops: twoStops,
    });
    expect(vertical).toMatchObject({
      type: 'linear-gradient',
      angle: expect.closeTo(90, 3),
    });
    expect(legacy).toMatchObject({ type: 'linear-gradient', angle: 45 });
    expect(noMatrix).toMatchObject({ type: 'linear-gradient', angle: 30 });
    expect(noMatrix).not.toHaveProperty('transform');
    expect(sheared).toMatchObject({
      type: 'linear-gradient',
      angle: expect.any(Number),
      transform: [0.8, 0.3, 0.05, -0.2, 0.9, 0.1],
    });
  });

  it('keeps radial defaults separate from imported radius and retains every non-linear matrix', () => {
    const extents = { m00: 2, m01: 0, m02: -0.5, m10: 0, m11: 2, m12: -0.5 };
    const shear = {
      m00: 1.2,
      m01: 0.1,
      m02: -0.1,
      m10: 0.05,
      m11: 1.1,
      m12: -0.2,
    };
    const whiteStop = [{ color: white, position: 0 }];
    const [fallback, inset, ...transformed] = convertFills([
      { type: 'GRADIENT_RADIAL', stops: oneStop },
      { type: 'GRADIENT_RADIAL', stops: whiteStop, transform: extents },
      { type: 'GRADIENT_RADIAL', stops: whiteStop, transform: shear },
      { type: 'GRADIENT_ANGULAR', stops: whiteStop, transform: shear },
      { type: 'GRADIENT_DIAMOND', stops: whiteStop, transform: shear },
    ]).map(({ paint }) => paint);
    expect(fallback).toMatchObject({
      type: 'radial-gradient',
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
    });
    expect(inset).toMatchObject({
      type: 'radial-gradient',
      center: { x: expect.closeTo(0.5, 3), y: expect.closeTo(0.5, 3) },
      radius: { x: expect.closeTo(0.25, 3), y: expect.closeTo(0.25, 3) },
    });
    expect(transformed).toHaveLength(3);
    for (const [index, type] of [
      'radial-gradient',
      'angular-gradient',
      'diamond-gradient',
    ].entries()) {
      expect(transformed[index]).toMatchObject({
        type,
        transform: [1.2, 0.1, -0.1, 0.05, 1.1, -0.2],
      });
    }
  });

  it('keeps authored weights and alignments distinct from defaults and omits unused dash fields', () => {
    expect(convertStrokes(undefined, 1, 'CENTER')).toEqual([]);
    const inside = convertStrokes([solid], 2, 'INSIDE');
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatchObject({
      weight: uniformValue(2),
      position: 'inside',
    });

    const [defaultStroke] = convertStrokes([solid], undefined, undefined);
    expect(defaultStroke).toMatchObject({
      weight: uniformValue(1),
      position: 'center',
    });
    const [solidStroke] = convertStrokes([solid], 2, 'CENTER');
    const [emptyDash] = convertStrokes(
      [solid],
      2,
      'CENTER',
      undefined,
      [],
      'NONE',
    );
    for (const stroke of [solidStroke, emptyDash]) {
      expect(stroke).not.toHaveProperty('dashPattern');
      expect(stroke).not.toHaveProperty('dashCap');
    }
  });

  it('copies authored dashes, including connector caps that degrade to butt', () => {
    for (const [dash, cap, expected] of [
      [[6, 3], 'ROUND', 'round'],
      [[4, 4], 'SQUARE', 'square'],
      [[5, 5], 'ARROW_LINES', 'butt'],
    ] as const) {
      const source = [...dash];
      const [stroke] = convertStrokes(
        [solid],
        2,
        'CENTER',
        undefined,
        source,
        cap,
      );
      source[0] = 100;
      expect(stroke).toMatchObject({
        dashPattern: [...dash],
        dashCap: expected,
      });
    }
  });

  it('models image fit and carries crop or tile geometry only on the matching fit', () => {
    const matrix = { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.5, m12: 0.1 };
    for (const [mode, fit, input, extras] of [
      ['FILL', 'cover', { transform: matrix, scale: 2 }, {}],
      ['FIT', 'contain', { transform: matrix }, {}],
      [
        'CROP',
        'crop',
        { transform: matrix },
        { cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1] },
      ],
      ['TILE', 'tile', { scale: 2 }, { tileScale: 2 }],
      [undefined, 'cover', {}, {}],
      ['SOMETHING_NEW', 'cover', {}, {}],
    ] as const) {
      const canonical = convertImageFit(mode);
      expect(canonical, mode).toBe(fit);
      expect(
        convertImageCropTile({ type: 'IMAGE', ...input }, canonical),
        mode,
      ).toEqual(extras);
    }
    expect(convertImageCropTile({ type: 'IMAGE' }, 'crop')).toEqual({});
    expect(convertImageCropTile({ type: 'IMAGE', scale: 0 }, 'tile')).toEqual(
      {},
    );
  });

  it('finds the first image when paint order also includes solid paint', () => {
    const paints = [
      solid,
      { type: 'IMAGE', image: { hash: new Uint8Array([1, 2, 3]) } },
      { type: 'IMAGE', image: { hash: new Uint8Array([4, 5, 6]) } },
    ];
    expect(hasImageFill(undefined)).toBeUndefined();
    expect(hasImageFill([solid])).toBeUndefined();
    expect(hasImageFill(paints)).toBe(paints[1]);
  });
});
