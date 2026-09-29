/**
 * The Set the Tokens list is narrowed to, and the Set the user last authored
 * into. Both are client-local picks resolved against the document: a Set that
 * no longer exists reads as `null`, derived on read and never written back.
 */
import { useMemo } from 'react';
import { useActiveTokenSetStore } from '../stores/activeTokenSet';
import { useOrderedSets } from './useTokens';

export interface TokenSetFilter {
  /** The narrowed Set, or `null` for every Set. */
  readonly filterSetId: string | null;
  readonly setFilter: (setId: string | null) => void;
  /** The explicit last pick, or `null` — never the first-Set fallback. */
  readonly lastUsedSetId: string | null;
}

export function useTokenSetFilter(): TokenSetFilter {
  const sets = useOrderedSets();
  const rawFilter = useActiveTokenSetStore((state) => state.filterSetId);
  const rawPick = useActiveTokenSetStore((state) => state.pickedSetId);
  const setFilter = useActiveTokenSetStore((state) => state.filter);

  return useMemo(() => {
    const existing = (id: string | null) =>
      id !== null && sets.some((candidate) => candidate.id === id) ? id : null;
    return {
      filterSetId: existing(rawFilter),
      setFilter,
      lastUsedSetId: existing(rawPick),
    };
  }, [sets, rawFilter, rawPick, setFilter]);
}
