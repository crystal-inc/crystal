import { useMemo } from 'react';
import type { MaterializedToken } from '@repo/engine/tokens';
import {
  useActiveTokenSet,
  useSetStatuses,
  useTokenSet,
} from '@/features/editor/core/tokens';
import { useEnabledTokens } from './useEnabledTokens';

/**
 * Why the active Set has nothing to offer. Five states, because "empty" is a
 * different fact each time and a surface that renders one blank card for all of
 * them is telling the reader the document is empty when it is not.
 */
export type ActiveSetEmptyReason =
  | 'no-sets'
  | 'set-empty'
  | 'reference-only'
  | 'disabled'
  | 'shadowed';

export interface ActiveSetApplicableTokens {
  /** The active Set's name, for a surface that has to say which Set it means. */
  readonly setName: string | null;
  /** Its Tokens that a layer can actually take. */
  readonly tokens: readonly MaterializedToken[];
  /** Why `tokens` is empty, when it is. `null` while there is something to show. */
  readonly emptyReason: ActiveSetEmptyReason | null;
}

/**
 * The applicable Tokens of the Set the designer has chosen.
 *
 * It NARROWS `useEnabledTokens` rather than restating it: applicability is one
 * question — is this Token's path one a property may take right now — and every
 * `MaterializedToken` already carries the Set it came from, so scoping is a
 * filter on the answer instead of a second computation of it. Restating the
 * predicate here is what would let an apply-only surface drift into offering
 * Tokens a property picker refuses.
 *
 * The Set's own status is read only to EXPLAIN an empty result, never to
 * produce one — the applicability filter has already done that, and deciding it
 * twice is how the two could disagree.
 */
export function useActiveSetApplicableTokens(): ActiveSetApplicableTokens {
  const { activeSetId } = useActiveTokenSet();
  const applicable = useEnabledTokens();
  const statuses = useSetStatuses();
  // `''` is the no-Set reading; the hook is total over a missing id and the
  // branch below never looks at what it returned in that case.
  const set = useTokenSet(activeSetId ?? '');

  return useMemo(() => {
    if (activeSetId === null) {
      return { setName: null, tokens: [], emptyReason: 'no-sets' };
    }

    const setName = set?.name ?? null;
    const tokens = applicable.filter((token) => token.setId === activeSetId);
    if (tokens.length > 0) return { setName, tokens, emptyReason: null };

    // A Set that does not participate is the common case and says so itself.
    const status = statuses.get(activeSetId) ?? 'enabled';
    if (status !== 'enabled') return { setName, tokens, emptyReason: status };

    // Participating and still empty: either it holds nothing, or everything it
    // holds is defined again by a Set further down the cascade, which is the
    // one that resolves. Both are worth distinguishing — "no Tokens in this
    // Set" would be a plain untruth about the second.
    if ((set?.tokens.size ?? 0) === 0) {
      return { setName, tokens, emptyReason: 'set-empty' };
    }
    return { setName, tokens, emptyReason: 'shadowed' };
  }, [activeSetId, applicable, statuses, set]);
}
