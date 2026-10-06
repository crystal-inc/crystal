/**
 * The participating Sets available in the Tokens List, its narrowed Set, and
 * the Set the user last authored into. A missing or disabled List filter reads
 * as `null`; the Table's authoring pick remains independent of participation.
 * All picks are resolved on read, without writing derived state back.
 */
import { useMemo } from 'react';
import type { MaterializedTokenSet } from '@repo/engine/tokens';
import { useActiveTokenSetStore } from '../stores/activeTokenSet';
import { useOrderedSets, useSetStatuses } from './useTokens';

export interface TokenSetFilter {
  /** Sets participating in the active configuration, including Reference only. */
  readonly filterableSets: readonly MaterializedTokenSet[];
  /** The narrowed participating Set, or `null` for the effective list. */
  readonly filterSetId: string | null;
  readonly setFilter: (setId: string | null) => void;
  /** The explicit last pick, or `null` — never the first-Set fallback. */
  readonly lastUsedSetId: string | null;
}

export function useTokenSetFilter(): TokenSetFilter {
  const sets = useOrderedSets();
  const statuses = useSetStatuses();
  const rawFilter = useActiveTokenSetStore((state) => state.filterSetId);
  const rawPick = useActiveTokenSetStore((state) => state.pickedSetId);
  const setFilter = useActiveTokenSetStore((state) => state.filter);

  return useMemo(() => {
    const existing = (id: string | null) =>
      id !== null && sets.some((candidate) => candidate.id === id) ? id : null;
    const filterableSets = sets.filter(
      (set) => statuses.get(set.id) !== 'disabled',
    );
    return {
      filterableSets,
      filterSetId: filterableSets.some((set) => set.id === rawFilter)
        ? rawFilter
        : null,
      setFilter,
      lastUsedSetId: existing(rawPick),
    };
  }, [sets, statuses, rawFilter, rawPick, setFilter]);
}
