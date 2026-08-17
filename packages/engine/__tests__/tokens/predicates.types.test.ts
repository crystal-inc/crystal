/**
 * Types-only tests — verify predicate type-narrowing on TokenValue.
 * Runs under vitest typecheck.include only; never executed at runtime.
 */
import { expectTypeOf } from 'vitest';
import type { TokenValue, ShadowPart } from '../../src/tokens/types';
import { hasSource, hasParts, isMultiShadow } from '../../src/tokens/predicates';

declare const value: TokenValue;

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
declare const v2: TokenValue;
if (hasSource(v2) && hasParts(v2)) {
  expectTypeOf(v2).toEqualTypeOf<never>();
}

// isMultiShadow narrows to ShadowPart[]
declare const sh: ShadowPart | ShadowPart[];
if (isMultiShadow(sh)) {
  expectTypeOf(sh).toEqualTypeOf<ShadowPart[]>();
} else {
  expectTypeOf(sh).toEqualTypeOf<ShadowPart>();
}
