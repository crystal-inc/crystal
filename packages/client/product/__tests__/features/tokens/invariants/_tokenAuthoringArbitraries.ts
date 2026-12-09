import { fc } from '@fast-check/vitest';
import {
  TOKEN_DOMAIN,
  type TokenCompositeField,
  type TokenType,
} from '@repo/engine/tokens';

/** Every composite field the registry declares, paired with its owning type. */
export const REGISTRY_COMPOSITE_FIELDS: readonly {
  readonly type: TokenType;
  readonly field: TokenCompositeField;
}[] = TOKEN_DOMAIN.types.flatMap((summary) =>
  summary.value.kind === 'composite'
    ? summary.value.fields.map((field) => ({ type: summary.type, field }))
    : [],
);

/** One composite field drawn from the registry. */
export const registryCompositeFieldArb =
  (): fc.Arbitrary<TokenCompositeField> =>
    fc.constantFrom(...REGISTRY_COMPOSITE_FIELDS.map(({ field }) => field));

/**
 * A lowerCamelCase identifier of the shape a composite field key takes —
 * including single-letter keys like Box Shadow's `x`, and keys carrying a digit.
 */
export const camelCaseKeyArb = (): fc.Arbitrary<string> =>
  fc
    .tuple(
      fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/),
      fc.array(fc.stringMatching(/^[A-Z][a-z0-9]{0,7}$/), { maxLength: 3 }),
    )
    .map(([head, rest]) => head + rest.join(''));
