import { TOKEN_DOMAIN, type TokenType } from '@repo/engine/tokens';
import type { Variable } from '@repo/engine/variables';
import { findTokenTypeSummary } from './tokenAuthoring';

/** One concrete Token type as the Tokens surfaces name it. */
export interface TokenTypeCatalogEntry {
  readonly type: TokenType;
  readonly label: string;
}

/**
 * One concrete Token type group as the Tokens surfaces render it.
 *
 * `tokens` may be empty: the catalog is the engine registry, not the data, so
 * a type with nothing authored still gets a row (and therefore a create
 * action) and a new user can discover every available Token type.
 */
export interface TokenTypeGroup<Token extends TypedToken = Variable>
  extends TokenTypeCatalogEntry {
  readonly tokens: readonly Token[];
}

/** The only thing grouping reads off a Token: its concrete registry type. */
type TypedToken = Pick<Variable, 'type'>;

/**
 * The canonical, registry-ORDERED catalog of concrete Token types.
 *
 * Derived from `TOKEN_DOMAIN.types` so there is exactly one type list in the
 * product. Never hand-maintain a second order or label map beside it — adding
 * a type to the engine registry is what adds it here.
 */
export const TOKEN_TYPE_CATALOG: readonly TokenTypeCatalogEntry[] =
  Object.freeze(
    TOKEN_DOMAIN.types.map((summary) =>
      Object.freeze({ type: summary.type, label: summary.label }),
    ),
  );

/**
 * The type a create form starts on when nothing seeds it.
 *
 * Named rather than spelled `'color'` at each call site: "what an unseeded
 * create form opens as" is one product decision, and the registry's first entry
 * is a different claim that happens to coincide today.
 */
export const DEFAULT_CREATE_TOKEN_TYPE: TokenType = 'color';

/**
 * Registry label for a concrete Token type; falls back to the raw type.
 *
 * Reads the ONE registry index (`tokenAuthoring`), so the catalog here and the
 * authoring schema there can never answer for different sets of types.
 */
export function tokenTypeLabel(type: string): string {
  return findTokenTypeSummary(type)?.label ?? type;
}

/**
 * Partition `tokens` into the full registry catalog, in registry order.
 *
 * Total over the registry — the result always has one entry per registered
 * type, in the registry's own order, whether or not any Token uses it. A Token
 * whose stored type is not registered is dropped rather than inventing a group
 * the registry does not declare; the registry is exhaustive over `TokenType`,
 * so that branch is unreachable for well-formed records. Callers that must
 * never hide a Token surface the leftovers themselves.
 */
export function groupTokensByRegistryType<Token extends TypedToken>(
  tokens: Iterable<Token>,
): readonly TokenTypeGroup<Token>[] {
  const buckets = new Map<TokenType, Token[]>(
    TOKEN_TYPE_CATALOG.map((entry) => [entry.type, []]),
  );
  for (const token of tokens) {
    buckets.get(token.type)?.push(token);
  }
  return TOKEN_TYPE_CATALOG.map((entry) => ({
    ...entry,
    tokens: buckets.get(entry.type) ?? [],
  }));
}
