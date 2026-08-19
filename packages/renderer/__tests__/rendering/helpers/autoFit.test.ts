import { describe, expect, it } from 'vitest';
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

describe('projectAutoFitContainer', () => {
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
