/**
 * `transformBoxesCoincide` — whether two placed boxes occupy EXACTLY the same
 * rectangle, under the full affine of both.
 *
 * Not "mostly the same", and not "one covers the other": the same size, the same
 * turn, the same place. A child one pixel short does not coincide, and neither
 * does one that is larger, offset, turned, sheared or mirrored. Translation,
 * ancestor transforms, rotation, skew and flip all count; fill opacity, contour,
 * clipping, stroke and effects describe what is PAINTED and are ignored.
 *
 * It takes placed boxes rather than node ids because its callers compare things
 * that reach geometry by different routes — a concrete node through
 * `nodeWorldAffine`, a logical instance layer through its resolved affine — and
 * only one of them has an id in the graph.
 */
import { describe, it, expect } from 'vitest';
import {
  concatAffine,
  rotationAffine,
  scaleAffine,
  transformAffine,
  translateAffine,
  transformBoxesCoincide,
  type Affine2D,
  type TransformBox,
} from '../../src/geometry';

interface BoxSpec {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
  readonly skew?: number;
  readonly flipHorizontal?: boolean;
}

/** A box placed exactly the way a node's own transform places it. */
function box(spec: BoxSpec, ancestor?: Affine2D): TransformBox {
  const local = transformAffine({
    x: spec.x ?? 0,
    y: spec.y ?? 0,
    width: spec.width,
    height: spec.height,
    rotation: spec.rotation ?? 0,
    ...(spec.skew === undefined ? {} : { skew: spec.skew }),
    ...(spec.flipHorizontal === undefined
      ? {}
      : { flipHorizontal: spec.flipHorizontal }),
  });
  return {
    worldAffine: ancestor ? concatAffine(ancestor, local) : local,
    width: spec.width,
    height: spec.height,
  };
}

const PARENT = box({ width: 200, height: 140 });

describe('transformBoxesCoincide — the boxes are the same rectangle', () => {
  it('accepts a child placed exactly on its parent', () => {
    expect(
      transformBoxesCoincide(box({ width: 200, height: 140 }), PARENT),
    ).toBe(true);
  });

  it('accepts a coinciding pair that a shared ancestor carries elsewhere', () => {
    const ancestor = concatAffine(
      concatAffine(translateAffine(-410, 260), rotationAffine(-23)),
      scaleAffine(2, 2),
    );
    expect(
      transformBoxesCoincide(
        box({ width: 200, height: 140 }, ancestor),
        box({ width: 200, height: 140 }, ancestor),
      ),
    ).toBe(true);
  });

  it('accepts a pair that shares a turn', () => {
    expect(
      transformBoxesCoincide(
        box({ width: 200, height: 140, rotation: 30 }),
        box({ width: 200, height: 140, rotation: 30 }),
      ),
    ).toBe(true);
  });

  it('accepts imperceptible import noise but refuses real dimension and pose changes', () => {
    for (const [label, spec, expected] of [
      ['rounded by an import', { width: 199.98, height: 140.01 }, true],
      ['a fraction under', { width: 200, height: 139.6 }, true],
      ['a fraction over', { width: 200.4, height: 140 }, true],
      [
        'nudged off its origin',
        { x: 0.3, y: -0.2, width: 200, height: 140 },
        true,
      ],
      ['one pixel short in height', { width: 200, height: 139 }, false],
      ['one pixel short in width', { width: 199, height: 140 }, false],
      ['just past the slack', { width: 200, height: 139.4 }, false],
      ['larger in one axis', { width: 200, height: 141 }, false],
      ['larger in both', { width: 220, height: 160 }, false],
      ['offset by a pixel', { x: 1, y: 0, width: 200, height: 140 }, false],
      ['turned', { width: 200, height: 140, rotation: 1 }, false],
      ['sheared', { width: 200, height: 140, skew: 5 }, false],
      ['mirrored', { width: 200, height: 140, flipHorizontal: true }, false],
    ] as const) {
      expect
        .soft(transformBoxesCoincide(box(spec), PARENT), label)
        .toBe(expected);
    }
  });
});

describe('transformBoxesCoincide — anything short of identical is refused', () => {
  it('refuses a larger child that merely contains its parent', () => {
    // The old rule counted this as full coverage. It is not the same rectangle.
    expect(
      transformBoxesCoincide(
        box({ x: -50, y: -50, width: 300, height: 240 }),
        PARENT,
      ),
    ).toBe(false);
  });

  it('refuses a pair whose turn differs only by the ancestor carrying one', () => {
    expect(
      transformBoxesCoincide(
        box({ width: 200, height: 140 }, rotationAffine(15)),
        PARENT,
      ),
    ).toBe(false);
  });
});

describe('transformBoxesCoincide — degenerate geometry fails closed', () => {
  it('fails closed independently for non-finite or empty dimensions in either role', () => {
    for (const [label, affected, spec] of [
      ['NaN width', 'child', { width: Number.NaN, height: 140 }],
      [
        'infinite height',
        'child',
        { width: 200, height: Number.POSITIVE_INFINITY },
      ],
      ['NaN width', 'parent', { width: Number.NaN, height: 140 }],
      ['zero height', 'parent', { width: 200, height: 0 }],
    ] as const) {
      const failed = box(spec);
      const child = affected === 'child' ? failed : PARENT;
      const parent = affected === 'parent' ? failed : PARENT;
      expect
        .soft(transformBoxesCoincide(child, parent), `${affected}: ${label}`)
        .toBe(false);
    }
  });

  it('refuses a child carried by a non-finite affine', () => {
    expect(
      transformBoxesCoincide(
        {
          worldAffine: translateAffine(Number.NaN, 0),
          width: 200,
          height: 140,
        },
        PARENT,
      ),
    ).toBe(false);
  });

  it('refuses a parent collapsed by a singular affine', () => {
    expect(
      transformBoxesCoincide(box({ width: 200, height: 140 }), {
        worldAffine: scaleAffine(0, 1),
        width: 200,
        height: 140,
      }),
    ).toBe(false);
  });

  it('refuses two boxes that are both degenerate rather than calling them equal', () => {
    expect(
      transformBoxesCoincide(
        box({ width: 0, height: 0 }),
        box({ width: 0, height: 0 }),
      ),
    ).toBe(false);
  });
});
