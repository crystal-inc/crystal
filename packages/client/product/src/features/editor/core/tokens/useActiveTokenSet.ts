/**
 * The Token Set being authored, and the one way to change it.
 *
 * Every surface that lists Token Sets reads the active one from here and
 * reports a click back through `selectSet`, so "which Set am I in" has one
 * answer wherever it is asked or changed.
 *
 * The stored pick is resolved against the document rather than trusted: a Set
 * the user chose can be deleted from another surface, and a document can hold
 * no Sets at all. The answer then falls back to the FIRST Set in cascade order
 * — the one a designer arrives on — which is derived on read rather than
 * written back, so nothing has to keep a stored id in step with the document.
 */

import { useMemo } from 'react';
import { useActiveTokenSetStore } from '../stores/activeTokenSet';
import { useOrderedSets } from './useTokens';

export interface ActiveTokenSet {
  /** The Set being authored — the pick while it exists, else the first one. */
  readonly activeSetId: string | null;
  /** Choose a Set. The one write path; surfaces hold no selection of their own. */
  readonly selectSet: (setId: string | null) => void;
}

export function useActiveTokenSet(): ActiveTokenSet {
  const sets = useOrderedSets();
  const pickedSetId = useActiveTokenSetStore((state) => state.pickedSetId);
  const selectSet = useActiveTokenSetStore((state) => state.pick);

  const activeSetId = useMemo(() => {
    if (pickedSetId !== null && sets.some((set) => set.id === pickedSetId)) {
      return pickedSetId;
    }
    return sets[0]?.id ?? null;
  }, [sets, pickedSetId]);

  return useMemo(() => ({ activeSetId, selectSet }), [activeSetId, selectSet]);
}
