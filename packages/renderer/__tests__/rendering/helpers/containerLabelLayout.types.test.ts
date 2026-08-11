import { expectTypeOf, it } from 'vitest';
import { computeContainerLabelLayout } from '../../../src/rendering/helpers/containerLabelLayout';

/**
 * The renderer's share of the arity half of the canonical-transform rule.
 *
 * `@repo/engine`'s `transform.types.test.ts` pins `getRotatedCornersWorld`'s
 * skew parameter as having no default, which is what makes the compiler visit
 * every call site. A FORWARDING WRAPPER reopens the hole one hop out: this
 * function takes the same box numbers and passes them straight through, so
 * giving its own `skewDeg` a default restores exactly the silence — its callers
 * compile without a shear, the label anchors to the corner of an unsheared box,
 * and the entry point's own rule never sees it.
 *
 * Eight required parameters: the five box numbers, the shear, the viewport and
 * the gap. Defaulting any of them makes the length a union and turns this red.
 */
it('the container-label anchor takes its skew angle, with no default', () => {
  expectTypeOf<Parameters<typeof computeContainerLabelLayout>['length']>().toEqualTypeOf<8>();
  expectTypeOf<Parameters<typeof computeContainerLabelLayout>[5]>().toEqualTypeOf<number>();
});
