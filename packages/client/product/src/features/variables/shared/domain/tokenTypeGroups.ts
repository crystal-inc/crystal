import { TOKEN_DOMAIN, type TokenType } from '@repo/engine/tokens';
import type { Variable } from '@repo/engine/variables';

/**
 * One concrete Token type group as the Tokens surfaces render it.
 *
 * `tokens` may be empty: the catalog is the engine registry, not the data, so
 * a type with nothing authored still gets a row (and therefore a create
 * action) and a new user can discover every available Token type.
 */
export interface TokenTypeGroup {
  readonly type: TokenType;
  readonly label: string;
  readonly tokens: readonly Variable[];
}

/**
 * The canonical, registry-ORDERED catalog of concrete Token types.
 *
 * Derived from `TOKEN_DOMAIN.types` so there is exactly one type list in the
 * product. Never hand-maintain a second order or label map beside it — adding
 * a type to the engine registry is what adds it here.
 */
export const TOKEN_TYPE_CATALOG: readonly TokenTypeGroup[] = Object.freeze(
  TOKEN_DOMAIN.types.map((summary) =>
    Object.freeze({
      type: summary.type,
      label: summary.label,
      tokens: Object.freeze([]) as readonly Variable[],
    }),
  ),
);

/** Registry label for a concrete Token type; falls back to the raw type. */
export function tokenTypeLabel(type: string): string {
  return (
    TOKEN_DOMAIN.types.find((summary) => summary.type === type)?.label ?? type
  );
}

/**
 * Partition `tokens` into the full registry catalog, in registry order.
 *
 * Total over the registry — the result always has one entry per registered
 * type, in the registry's own order, whether or not any Token uses it. A Token
 * whose stored type is not registered is dropped rather than inventing a group
 * the registry does not declare; the registry is exhaustive over `TokenType`,
 * so that branch is unreachable for well-formed records.
 */
export function groupTokensByRegistryType(
  tokens: Iterable<Variable>,
): readonly TokenTypeGroup[] {
  const buckets = new Map<TokenType, Variable[]>(
    TOKEN_DOMAIN.types.map((summary) => [summary.type, []]),
  );
  for (const token of tokens) {
    buckets.get(token.type)?.push(token);
  }
  return TOKEN_DOMAIN.types.map((summary) => ({
    type: summary.type,
    label: summary.label,
    tokens: buckets.get(summary.type) ?? [],
  }));
}
