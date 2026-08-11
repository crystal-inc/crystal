import { describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { isInstanceSizedLike } from '@repo/engine/scene';

const BOX = {
  x: 0,
  y: 0,
  width: 240,
  height: 140,
  rotation: 0,
} as const;

describe('isInstanceSizedLike', () => {
  it('ignores placement and compares only variant-owned dimensions', () => {
    const variant = createTestNode('frame', { transform: BOX });
    const instance = createInstanceNode({
      transform: { ...BOX, x: 500, y: 300 },
      componentSetId: 'set',
      variantId: variant.id,
    });

    expect(isInstanceSizedLike(instance, variant)).toBe(true);
    expect(
      isInstanceSizedLike(
        {
          ...instance,
          components: {
            ...instance.components,
            transform: { ...instance.components.transform, width: 300 },
          },
        },
        variant,
      ),
    ).toBe(false);
  });

  it('preserves explicit dimension ownership even at the same resolved size', () => {
    const variant = createTestNode('frame', { transform: BOX });
    const instance = createInstanceNode({
      transform: BOX,
      componentSetId: 'set',
      variantId: variant.id,
    });
    instance.components.valueSources = {
      sources: { 'transform:width': { source: '{card.width}' } },
    };

    expect(isInstanceSizedLike(instance, variant)).toBe(false);
  });
});
