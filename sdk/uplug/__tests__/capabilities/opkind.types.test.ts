import { expectTypeOf, test } from 'vitest';
import type { OpKind } from '../../src/capabilities/descriptor';
import type { Operation } from '../../src/ir/operation';

// OpKind is DERIVED from Operation (minus the non-config-driven ops 'remove' and
// 'set-component-property'), so it can never advertise a write path the operation
// union doesn't carry. This types-test pins that tie: any drift where OpKind names
// a non-Operation kind is a compile error here.
test('OpKind is a subset of the real Operation stream kinds', () => {
  expectTypeOf<OpKind>().toExtend<Operation['kind']>();
});

test("OpKind is exactly Operation kinds minus 'remove' and 'set-component-property'", () => {
  expectTypeOf<OpKind>().toEqualTypeOf<Exclude<Operation['kind'], 'remove' | 'set-component-property'>>();
});
