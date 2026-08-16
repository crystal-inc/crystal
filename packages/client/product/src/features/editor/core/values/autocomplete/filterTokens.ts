import type {
  BindingTarget,
  TokenType,
  MaterializedTokenSet,
  Token,
} from '@repo/engine/variables';
import {
  propertyTargetForBindingTarget,
  TOKEN_DOMAIN,
} from '@repo/engine/tokens';

export interface TokenMatch {
  path: string;
  setName: string;
  token: Token;
}

/** Canonical autocomplete matrix for a concrete Property target. */
export function compatibleTokenTypesForTarget(
  target: BindingTarget,
): readonly TokenType[] {
  return (
    TOKEN_DOMAIN.forProperty(propertyTargetForBindingTarget(target))?.types ??
    []
  );
}

/** Filter tokens across all sets by query, compatible types, and excluded paths. */
export function filterTokens(
  sets: ReadonlyMap<string, MaterializedTokenSet>,
  options: {
    query?: string;
    compatibleTypes?: TokenType[];
    allowedPaths?: ReadonlySet<string>;
    excludePath?: string;
    limit?: number;
  },
): TokenMatch[] {
  const lower = options.query?.toLowerCase() ?? '';
  const results: TokenMatch[] = [];

  for (const [, set] of sets) {
    for (const token of set.tokens.values()) {
      const path = token.path ?? token.name;
      if (path === options.excludePath) continue;
      if (options.allowedPaths && !options.allowedPaths.has(path)) continue;
      if (
        options.compatibleTypes &&
        !options.compatibleTypes.includes(token.type)
      )
        continue;
      if (lower && !path.toLowerCase().includes(lower)) continue;
      results.push({ path, setName: set.name, token });
    }
  }

  return options.limit !== undefined
    ? results.slice(0, options.limit)
    : results;
}
