import { useMemo } from 'react';
import {
  useEnabledTokenPaths,
  useOrderedSets,
  useParticipatingTokenSets,
  useSetStatuses,
} from '@/features/editor/core/tokens';
import {
  deriveEffectiveTokens,
  type EffectiveTokenEntry,
} from '../../domain/effectiveTokens';

/**
 * One Set's Tokens as the Table lists them — the List's own derivation
 * narrowed to that Set, so a disabled or reference-only Set's rows carry the
 * same reason the List's dimmed pills do.
 */
export function useSetTableEntries(
  setId: string | null,
): readonly EffectiveTokenEntry[] {
  const orderedSets = useOrderedSets();
  const participating = useParticipatingTokenSets();
  const enabledPaths = useEnabledTokenPaths();
  const statuses = useSetStatuses();
  return useMemo(
    () =>
      setId === null || !orderedSets.some((set) => set.id === setId)
        ? []
        : deriveEffectiveTokens({
            orderedSets,
            participating,
            enabledPaths,
            statuses,
            filterSetId: setId,
          }),
    [setId, orderedSets, participating, enabledPaths, statuses],
  );
}
