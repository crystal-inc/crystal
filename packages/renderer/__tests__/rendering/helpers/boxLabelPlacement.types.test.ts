import { expectTypeOf, it } from 'vitest';
import type { OrientedLabelBox } from '../../../src/rendering/helpers/boxLabelPlacement';

/**
 * The renderer's share of the arity half of the canonical-transform rule.
 *
 * `@repo/engine`'s `transform.types.test.ts` pins `getRotatedCornersWorld`'s
 * skew parameter as having no default, which is what makes the compiler visit
 * every call site. `OrientedLabelBox` is this package's one hop out from that
 * entry point: every label placement describes its box as one of these records,
 * and `resolveBoxLabelPlacement` forwards the record's `skew` straight into
 * `getRotatedCornersWorld`. Making the field OPTIONAL would restore exactly the
 * silence the engine's rule removes — every construction site would compile
 * without a shear, each label would anchor to the corner of an unsheared box,
 * and the entry point's own rule would never see it.
 *
 * This is stronger than the forwarding-function arity check it replaces: the
 * record is the shared vocabulary, so a required field makes the compiler visit
 * every construction site there will ever be, including the one written
 * tomorrow — which is precisely what a runtime test cannot do, since it can only
 * exercise the call sites someone thought of.
 *
 * Two assertions because an optional field fails them differently: it drops out
 * of the `Required<…>` identity, and it widens the field's own type to
 * `number | undefined`.
 */
it('the oriented label box requires its skew angle, with no default', () => {
  expectTypeOf<OrientedLabelBox>().toEqualTypeOf<Required<OrientedLabelBox>>();
  expectTypeOf<OrientedLabelBox['skew']>().toEqualTypeOf<number>();
});
