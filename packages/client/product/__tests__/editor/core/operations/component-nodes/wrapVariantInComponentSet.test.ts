import { describe, expect, it } from 'vitest';

import { createNode } from '@repo/engine/nodes';

import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';

/**
 * The synthetic Set must sit exactly where the variant sits.
 *
 * This used to be a field-by-field copy, which is a copy that silently loses
 * whatever field it was not told about — it had already lost `skew`. The
 * assertion is therefore written against the WHOLE placement rather than field
 * by field: restating the fields here would go stale in exactly the same way the
 * code did.
 */
describe('wrapVariantInComponentSet', () => {
  it('gives the synthetic Set the variant`s whole placement', () => {
    const placement = {
      x: 40,
      y: 25,
      width: 120,
      height: 80,
      rotation: 30,
      skew: -22,
      flipHorizontal: true,
    };
    const variant = createNode('frame', { transform: { ...placement } });

    const set = wrapVariantInComponentSet(variant);

    expect(set.components.transform).toEqual(placement);
  });

  it('re-seats the variant at its Set`s origin, keeping the rest of its placement', () => {
    const variant = createNode('frame', {
      transform: {
        x: 40,
        y: 25,
        width: 120,
        height: 80,
        rotation: 30,
        skew: -22,
      },
    });

    wrapVariantInComponentSet(variant);

    // The variant becomes the Set's only child, so its own x/y are now
    // Set-relative; its shape is untouched.
    expect(variant.components.transform).toEqual({
      x: 0,
      y: 0,
      width: 120,
      height: 80,
      rotation: 30,
      skew: -22,
    });
  });
});
