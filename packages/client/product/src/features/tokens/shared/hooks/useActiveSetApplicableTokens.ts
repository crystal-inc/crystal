import { useMemo } from 'react';
import type { MaterializedToken } from '@repo/engine/tokens';
import {
  useActiveTokenSet,
  useParticipatingTokenSets,
  useSetStatuses,
  useTokenSet,
} from '@/features/editor/core/tokens';
import { useEnabledTokens } from './useEnabledTokens';

/**
 * Why the active Set has nothing to show. Four states, because "empty" is a
 * different fact each time and a surface that renders one blank card for all of
 * them is telling the reader the document is empty when it is not.
 *
 * A `reference-only` Set is deliberately NOT among them: it has Tokens to show
 * — see `applicable`.
 */
export type ActiveSetEmptyReason =
  | 'no-sets'
  | 'set-empty'
  | 'disabled'
  | 'shadowed';

export interface ActiveSetTokens {
  /** The active Set's name, for a surface that has to say which Set it means. */
  readonly setName: string | null;
  /** What the Set has to show. Empty exactly when `emptyReason` is set. */
  readonly tokens: readonly MaterializedToken[];
  /**
   * Whether a layer may TAKE these Tokens.
   *
   * `false` means readable, not applicable — the Set lends its Tokens to other
   * Tokens' references and to nothing else. A surface must render them so that
   * they can be read and cannot be applied; it must not quietly drop them, and
   * it must not offer an apply that goes nowhere.
   */
  readonly applicable: boolean;
  /** Why `tokens` is empty, when it is. `null` while there is something to show. */
  readonly emptyReason: ActiveSetEmptyReason | null;
}

/**
 * The Tokens of the Set the designer has chosen, and whether a layer may take
 * them.
 *
 * This is the ONE place the readable/applicable split is decided, so a surface
 * that lists Tokens cannot forget the rule — it is handed the answer with the
 * list and has to say what it did with it. Both halves of the answer come from
 * the canonical resolution rather than from re-reading a status:
 *
 *   - APPLICABLE is `useEnabledTokens` narrowed to this Set. Applicability is
 *     one question — may a property take this path right now — and every
 *     `MaterializedToken` already carries the Set it came from, so scoping is a
 *     filter on that answer rather than a second computation of it.
 *   - READABLE falls back to what the Set contributes to resolution at all.
 *     A `reference-only` Set is in the flat context (other Tokens may reference
 *     it) while none of its paths are enabled, which is exactly the gap between
 *     the two reads.
 *
 * A `disabled` Set is in neither, and stays that way: it is ignored completely,
 * so there is nothing to read there either.
 *
 * The Set's own status is consulted only to tell those two apart and to EXPLAIN
 * an empty result — never to decide applicability, which the engine has already
 * decided.
 */
export function useActiveSetApplicableTokens(): ActiveSetTokens {
  const { activeSetId } = useActiveTokenSet();
  const applicableTokens = useEnabledTokens();
  const participating = useParticipatingTokenSets();
  const statuses = useSetStatuses();
  // `''` is the no-Set reading; the hook is total over a missing id and the
  // branch below never looks at what it returned in that case.
  const set = useTokenSet(activeSetId ?? '');

  return useMemo((): ActiveSetTokens => {
    if (activeSetId === null) {
      return {
        setName: null,
        tokens: [],
        applicable: false,
        emptyReason: 'no-sets',
      };
    }

    const setName = set?.name ?? null;
    const offered = applicableTokens.filter(
      (token) => token.setId === activeSetId,
    );
    if (offered.length > 0) {
      return { setName, tokens: offered, applicable: true, emptyReason: null };
    }

    // Nothing to apply. A Reference Set still has something to READ: its
    // Tokens are what other Sets are built out of, and a designer opening it
    // is looking them up rather than reaching for them.
    const status = statuses.get(activeSetId) ?? 'enabled';
    if (status === 'reference-only') {
      const lent = [...(participating.get(activeSetId)?.tokens.values() ?? [])];
      if (lent.length > 0) {
        return { setName, tokens: lent, applicable: false, emptyReason: null };
      }
    }

    if (status === 'disabled') {
      return {
        setName,
        tokens: [],
        applicable: false,
        emptyReason: 'disabled',
      };
    }
    // Participating and still empty: either it holds nothing, or everything it
    // holds is defined again by a Set further down the cascade, which is the
    // one that resolves. Both are worth distinguishing — "no Tokens in this
    // Set" would be a plain untruth about the second.
    if ((set?.tokens.size ?? 0) === 0) {
      return {
        setName,
        tokens: [],
        applicable: false,
        emptyReason: 'set-empty',
      };
    }
    return { setName, tokens: [], applicable: false, emptyReason: 'shadowed' };
  }, [activeSetId, applicableTokens, participating, statuses, set]);
}
