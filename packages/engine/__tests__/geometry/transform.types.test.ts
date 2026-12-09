import { expectTypeOf, it } from 'vitest';
import {
  boundsForTransformedBox,
  getRotatedCornersWorld,
} from '../../src/geometry/transform';

/**
 * The half of the canonical-transform rule ESLint cannot express.
 *
 * The lint guard (`@repo/eslint-config/transform-guard`) stops a guarded file
 * building a matrix from an angle. It cannot state the OTHER half of the rule:
 * that these two entry points still take their skew angle, and take it with no
 * DEFAULT. A default is what made a dropped shear silent — `skewDeg = 0`
 * compiles at a five-argument call, returns the corners of a different,
 * unsheared shape, and reports nothing. Without one, the compiler's arity check
 * visits every call site, present and future, which is why the property worth
 * asserting is the arity itself rather than a re-walk of the callers.
 *
 * `Parameters<F>['length']` is exactly that property, and it is checked by the
 * compiler rather than by reading source: a required six-parameter function has
 * `length: 6`, while giving the last one a default makes it optional and the
 * length becomes `5 | 6`. Either removing the parameter or defaulting it turns
 * this red.
 */
it('the corner projections take their skew angle, with no default', () => {
  expectTypeOf<
    Parameters<typeof getRotatedCornersWorld>['length']
  >().toEqualTypeOf<6>();
  expectTypeOf<
    Parameters<typeof getRotatedCornersWorld>[5]
  >().toEqualTypeOf<number>();

  expectTypeOf<
    Parameters<typeof boundsForTransformedBox>['length']
  >().toEqualTypeOf<6>();
  expectTypeOf<
    Parameters<typeof boundsForTransformedBox>[5]
  >().toEqualTypeOf<number>();
});
