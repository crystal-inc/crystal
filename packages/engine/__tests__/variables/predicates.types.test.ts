/**
 * Types-only tests — verify predicate type-narrowing on AnyVariableValue.
 * Runs under vitest typecheck.include only; never executed at runtime.
 */
import { expectTypeOf } from 'vitest';
import type { AnyVariableValue, BoxShadowPart } from '../../src/variables/types';
import { hasSource, hasParts, isMultiShadow } from '../../src/variables/predicates';

declare const value: AnyVariableValue;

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
declare const v2: AnyVariableValue;
if (hasSource(v2) && hasParts(v2)) {
  expectTypeOf(v2).toEqualTypeOf<never>();
}

// isMultiShadow narrows to BoxShadowPart[]
declare const sh: BoxShadowPart | BoxShadowPart[];
if (isMultiShadow(sh)) {
  expectTypeOf(sh).toEqualTypeOf<BoxShadowPart[]>();
} else {
  expectTypeOf(sh).toEqualTypeOf<BoxShadowPart>();
}
