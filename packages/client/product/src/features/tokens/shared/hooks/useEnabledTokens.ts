import { useMemo } from 'react';
import type { MaterializedToken } from '@repo/engine/tokens';
import {
  useEnabledTokenPaths,
  useParticipatingTokenSets,
} from '@/features/editor/core/tokens';

/**
 * Every Token a designer can actually apply right now, as one flat list.
 *
 * ENABLED, not merely present: a `reference-only` Set lends its Tokens to other
 * Tokens' references without offering them to a property, so a surface whose
 * whole purpose is applying must not list them. `getEnabledPaths` is the same
 * answer the property pickers ask for, so the two cannot drift.
 *
 * Already deduplicated by the cascade — the resolution context keeps one winner
 * per path — so a path defined in two Sets appears once, as the Set order says
 * it resolves.
 *
 * Deliberately unordered by Set: a surface that shows the effective vocabulary
 * has no Set to name, and grouping by one would suggest a choice that is not on
 * offer.
 */
export function useEnabledTokens(): readonly MaterializedToken[] {
  const sets = useParticipatingTokenSets();
  const enabledPaths = useEnabledTokenPaths();

  return useMemo(() => {
    const enabled: MaterializedToken[] = [];
    for (const set of sets.values()) {
      for (const token of set.tokens.values()) {
        if (enabledPaths.has(token.path)) enabled.push(token);
      }
    }
    return enabled;
  }, [sets, enabledPaths]);
}
