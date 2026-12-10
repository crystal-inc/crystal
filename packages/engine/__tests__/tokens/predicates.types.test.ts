/**
 * Types-only tests — verify predicate type-narrowing on TokenValue.
 * Runs under vitest typecheck.include only; never executed at runtime.
 */
import { expectTypeOf, test } from 'vitest';
import type { TokenValue } from '../../src/tokens/types';
import { hasSource, hasParts } from '../../src/tokens/predicates';

declare const value: TokenValue;
declare const v2: TokenValue;

test('token value predicates narrow', () => {
  // hasSource narrows to a value that definitely carries `source: string`
  if (hasSource(value)) {
    expectTypeOf(value.source).toEqualTypeOf<string>();
  }

  // hasParts narrows to the parts-bearing branch — `parts` is the discriminant.
  // We only assert `parts` is defined; the specific shape is type-dependent.
  if (hasParts(value)) {
    expectTypeOf(value).toMatchTypeOf<{ parts: unknown }>();
  }

  // hasSource ∧ hasParts narrows to `never` — proves mutual exclusion at the type level.
  if (hasSource(v2) && hasParts(v2)) {
    expectTypeOf(v2).toEqualTypeOf<never>();
  }
});
