import {
  canBindToken,
  TOKEN_DOMAIN,
  compositePropertySourceTargetForToken,
  type BindingTarget,
  type CompositePropertySourceTarget,
  type Token,
  type TokenPropertyTarget,
} from '@repo/engine/tokens';
import type { FilteredTokenGroup } from '../../shared/types';

/** What a picker offers: the Tokens one Property accepts, or one composite style. */
export type PickerAccepts =
  | { readonly kind: 'binding'; readonly target: BindingTarget }
  | { readonly kind: 'source'; readonly property: TokenPropertyTarget }
  | CompositePropertySourceTarget;

/** The registry answers both questions — no type table of our own. */
export function pickerAcceptsToken(
  accepts: PickerAccepts,
  token: Token,
): boolean {
  if (accepts.kind === 'binding') return canBindToken(token, accepts.target);
  if (accepts.kind === 'source')
    return (
      TOKEN_DOMAIN.forProperty(accepts.property)?.types.includes(token.type) ??
      false
    );
  return (
    compositePropertySourceTargetForToken(token.type)?.property ===
    accepts.property
  );
}

export interface PickerGroupsInput {
  readonly accepts: PickerAccepts;
  readonly query: string;
  /** Sets in cascade order. */
  readonly sets: readonly { readonly id: string; readonly name: string }[];
  /** Path → the Token that wins it, as the resolution snapshot holds it. */
  readonly flatContext: ReadonlyMap<string, Token>;
  /** Paths whose winner sits in an enabled Set — the only ones a Property may bind. */
  readonly enabledPaths: ReadonlySet<string>;
}

/**
 * The picker's list: compatible Tokens from participating Sets, grouped by Set
 * in cascade order. `query` is a literal, case-insensitive substring of the
 * path — never a pattern.
 */
export function buildPickerGroups(
  input: PickerGroupsInput,
): FilteredTokenGroup[] {
  const query = input.query.trim().toLowerCase();
  const groups: FilteredTokenGroup[] = [];
  for (const set of input.sets) {
    const tokens: FilteredTokenGroup['tokens'] = [];
    for (const [path, candidate] of input.flatContext) {
      if (candidate.setId !== set.id) continue;
      if (input.accepts.kind !== 'source' && !input.enabledPaths.has(path))
        continue;
      if (!pickerAcceptsToken(input.accepts, candidate)) continue;
      if (query !== '' && !path.toLowerCase().includes(query)) continue;
      tokens.push({ path, token: candidate });
    }
    if (tokens.length > 0) {
      groups.push({ setId: set.id, setName: set.name, tokens });
    }
  }
  return groups;
}
