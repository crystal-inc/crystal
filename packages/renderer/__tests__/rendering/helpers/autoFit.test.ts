import { describe, expect, it } from 'vitest';
import {
  concatAffine,
  mapAffinePoint,
  transformAffine,
} from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { projectAutoFitContainer } from '../../../src/rendering/helpers/autoFit';

/** A component set and its variants, laid out 200x100 with a 60-unit gap. */
function componentSet(variantCount: number) {
  const set = createNode('frame', {
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    componentSet: { defaultVariantId: 'v0', variantAxes: [] },
  });
  const variants = Array.from({ length: variantCount }, (_, index) =>
    createNode('frame', {
      transform: {
        x: 20,
        y: 20 + index * 160,
        width: 200,
        height: 100,
        rotation: 0,
      },
      componentVariant: { coordinates: {} },
    }),
  );
  return { set, variants };
}

function fittedFractionalSet() {
  const { set, variants } = componentSet(1);
  set.components.transform = {
    x: 71.01834358684074,
    y: 30.938855759221852,
    width: 137.96331282631854,
    height: 128.12228848155632,
    rotation: 0,
  };
  variants[0]!.components.transform = {
    x: 8.9816564131592,
    y: 29.061144240778177,
    width: 120,
    height: 70,
    rotation: -37,
    flipHorizontal: true,
  };
  return { set, variants };
}

describe('projectAutoFitContainer', () => {
  it('reuses an already fitted wrapper and retains each real fractional edit', () => {
    const { set, variants } = fittedFractionalSet();
    const variant = variants[0]!;
    const settled = projectAutoFitContainer(set, variants);
    expect(settled?.transform).toBe(set.components.transform);
    expect(settled?.childOffset).toEqual({ x: 0, y: 0 });

    const edits = [
      ['x', 1e-8],
      ['x', -1e-8],
      ['y', 1e-8],
      ['y', -1e-8],
      ['width', 1e-8],
      ['height', 1e-8],
    ] as const;
    for (const [field, delta] of edits) {
      const description = `${field} ${delta}`;
      const edited = {
        ...variant,
        components: {
          ...variant.components,
          transform: {
            ...variant.components.transform,
            [field]: variant.components.transform[field] + delta,
          },
        },
      };
      const projection = projectAutoFitContainer(set, [edited]);
      expect(projection, description).not.toBeNull();
      if (field === 'x' || field === 'y') {
        expect(
          Math.abs(projection!.childOffset[field]),
          description,
        ).toBeGreaterThan(Math.abs(delta) / 2);
      } else {
        expect(
          Math.abs(
            projection!.transform[field] - set.components.transform[field],
          ),
          description,
        ).toBeGreaterThan(delta / 2);
      }
    }
  });

  it('hugs the rotated variant box rather than its unrotated dimensions', () => {
    const { set, variants } = componentSet(1);
    variants[0]!.components.transform = {
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      rotation: 90,
    };
    const projection = projectAutoFitContainer(set, variants);
    expect(projection?.transform).toMatchObject({
      x: 25,
      y: -25,
      width: 50,
      height: 100,
    });
    expect(projection?.childOffset).toEqual({ x: 25, y: -25 });
  });

  it('hugs a lone variant with no padding, so the set box IS the variant box', () => {
    // Load-bearing beyond presentation: it makes "a set whose box coincides
    // exactly with its child" a reachable document state, which every rule that
    // compares a parent's box with a child's will meet — see the parent-entry
    // guard, which answers it by asking whether the parent can be clicked at all.
    const { set, variants } = componentSet(1);

    const projection = projectAutoFitContainer(set, variants);

    expect(projection?.transform).toMatchObject({ width: 200, height: 100 });
    expect(projection?.childOffset).toEqual({ x: 20, y: 20 });
  });

  it('insets a set of two variants by its configured padding', () => {
    const { set, variants } = componentSet(2);

    const projection = projectAutoFitContainer(set, variants);

    // Union is 200x260; 20 units on every side make it 240x300.
    expect(projection?.transform).toMatchObject({ width: 240, height: 300 });
    expect(projection?.childOffset).toEqual({ x: 0, y: 0 });
  });

  it('preserves child placement while refitting a rotated and mirrored container', () => {
    const { set, variants } = componentSet(1);
    set.components.transform = {
      x: 100,
      y: 80,
      width: 400,
      height: 300,
      rotation: 30,
      skew: -20,
      flipHorizontal: true,
    };
    const child = variants[0]!;
    const before = concatAffine(
      transformAffine(set.components.transform),
      transformAffine(child.components.transform),
    );
    const projection = projectAutoFitContainer(set, variants)!;
    const after = concatAffine(
      transformAffine(projection.transform),
      transformAffine({
        ...child.components.transform,
        x: child.components.transform.x - projection.childOffset.x,
        y: child.components.transform.y - projection.childOffset.y,
      }),
    );
    for (const point of [
      { x: 0, y: 0 },
      { x: 200, y: 100 },
    ]) {
      const oldPoint = mapAffinePoint(before, point);
      const newPoint = mapAffinePoint(after, point);
      expect(newPoint.x).toBeCloseTo(oldPoint.x, 9);
      expect(newPoint.y).toBeCloseTo(oldPoint.y, 9);
    }
  });

  it('fails closed instead of publishing non-finite container geometry', () => {
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: {
        x: 10,
        y: 20,
        width: 30,
        height: 40,
        rotation: 0,
      },
    });
    child.components.transform.width = Number.POSITIVE_INFINITY;

    expect(projectAutoFitContainer(group, [child])).toBeNull();
  });
});
