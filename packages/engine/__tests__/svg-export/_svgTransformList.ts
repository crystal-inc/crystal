import type { Affine2D } from '../../src/geometry/affine';
import type { Point } from '../../src/geometry/types';

/**
 * Support module for the specs that check an exported `transform` attribute
 * MEANS what the exporter intended, rather than merely reading plausibly.
 *
 * It evaluates SVG's transform-list grammar — not the particular list the
 * exporter happens to emit — so a changed order, a flipped sign, a dropped
 * function or a switch to another notation all land as a different matrix. That
 * is what lets one assertion outlive a change of text form: the question it asks
 * is "where does this put the shape", which has the same answer in every
 * notation.
 *
 * Composition and the per-function matrices are re-written here rather than
 * imported from `geometry/affine.ts`: a spec must not check the engine's output
 * with the engine's own arithmetic, or a wrong convention on both sides would
 * agree with itself.
 *
 * The `_` prefix marks it a non-runnable support module per testing-conventions;
 * it matches no include glob.
 */

const DEG_TO_RAD = Math.PI / 180;

const IDENTITY: Affine2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

function translation(tx: number, ty: number): Affine2D {
  return { a: 1, b: 0, c: 0, d: 1, tx, ty };
}

/** `left · right` — apply `right` first. */
function concat(left: Affine2D, right: Affine2D): Affine2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    tx: left.a * right.tx + left.c * right.ty + left.tx,
    ty: left.b * right.tx + left.d * right.ty + left.ty,
  };
}

/**
 * One SVG transform function's matrix, straight from the SVG 1.1 definitions.
 * An unknown name THROWS rather than resolving to the identity, so a mis-typed
 * or newly introduced function fails the spec instead of being silently dropped.
 */
function functionMatrix(name: string, args: readonly number[]): Affine2D {
  switch (name) {
    case 'translate':
      return translation(args[0]!, args[1] ?? 0);
    case 'rotate': {
      const radians = args[0]! * DEG_TO_RAD;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const rotation: Affine2D = {
        a: cos,
        b: sin,
        c: -sin,
        d: cos,
        tx: 0,
        ty: 0,
      };
      if (args.length === 1) return rotation;
      const [, cx = 0, cy = 0] = args;
      return concat(
        concat(translation(cx, cy), rotation),
        translation(-cx, -cy),
      );
    }
    case 'scale':
      return { a: args[0]!, b: 0, c: 0, d: args[1] ?? args[0]!, tx: 0, ty: 0 };
    case 'skewX':
      return {
        a: 1,
        b: 0,
        c: Math.tan(args[0]! * DEG_TO_RAD),
        d: 1,
        tx: 0,
        ty: 0,
      };
    case 'skewY':
      return {
        a: 1,
        b: Math.tan(args[0]! * DEG_TO_RAD),
        c: 0,
        d: 1,
        tx: 0,
        ty: 0,
      };
    case 'matrix':
      return {
        a: args[0]!,
        b: args[1]!,
        c: args[2]!,
        d: args[3]!,
        tx: args[4]!,
        ty: args[5]!,
      };
    default:
      throw new Error(`Unsupported SVG transform function: ${name}`);
  }
}

/** Evaluate an SVG `transform` attribute value into its matrix, left to right. */
export function evaluateSvgTransform(value: string | null): Affine2D {
  if (value === null) return IDENTITY;
  const functions = [...value.matchAll(/([a-zA-Z]+)\(([^)]*)\)/g)];
  if (functions.length === 0) {
    throw new Error(`Not an SVG transform list: ${JSON.stringify(value)}`);
  }

  let matrix = IDENTITY;
  for (const [, name, rawArgs] of functions) {
    const args = rawArgs!
      .split(/[\s,]+/)
      .filter((arg) => arg.length > 0)
      .map((arg) => {
        const parsed = Number.parseFloat(arg);
        if (!Number.isFinite(parsed)) {
          throw new Error(
            `Unparseable SVG transform argument: ${JSON.stringify(arg)}`,
          );
        }
        return parsed;
      });
    matrix = concat(matrix, functionMatrix(name!, args));
  }
  return matrix;
}

/** The value of the FIRST `transform="…"` attribute in a document, or null. */
export function firstTransformAttr(svg: string): string | null {
  return /\stransform="([^"]*)"/.exec(svg)?.[1] ?? null;
}

/** Parse a `viewBox="x y w h"` into its four numbers. */
export function parseViewBox(svg: string): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const raw = /\sviewBox="([^"]*)"/.exec(svg)?.[1];
  if (raw === undefined) throw new Error('document has no viewBox');
  const [x, y, w, h] = raw.split(/[\s,]+/).map(Number);
  return { x: x!, y: y!, w: w!, h: h! };
}

export function mapPoint(matrix: Affine2D, point: Point): Point {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.tx,
    y: matrix.b * point.x + matrix.d * point.y + matrix.ty,
  };
}

/** The four corners of a `width × height` box in its own local frame. */
export function localCorners(width: number, height: number): readonly Point[] {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}
