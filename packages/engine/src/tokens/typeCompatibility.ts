/**
 * Reference type compatibility between two Token types.
 *
 * A Token's authored source may reference another Token, and §12's
 * "reference type mismatch" is decided here: a reference resolves when the
 * referenced Token's type IS the expected type, or when the expected type is
 * an umbrella that subsumes it. `number` is the only umbrella today — a Token
 * declared `number` accepts a `sizing`, `spacing` or `opacity` reference,
 * because every one of those resolves to a bare number.
 *
 * This is a value relation, not a creation vocabulary: there is no "pick a
 * general type, then specialize" funnel, and no UI derives its type list from
 * here. The catalog every surface shows is `TOKEN_DOMAIN.types`.
 */

import { DIMENSION_SUBTYPES } from '../variables/helpers';

const UMBRELLA_SUBTYPES: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  number: new Set<string>([...DIMENSION_SUBTYPES, 'opacity']),
});

/**
 * True when `umbrella` subsumes the more specific `specific`. A type never
 * subsumes itself — callers check exact equality first.
 */
export function subsumesTokenType(umbrella: string, specific: string): boolean {
  return UMBRELLA_SUBTYPES[umbrella]?.has(specific) ?? false;
}
