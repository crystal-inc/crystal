import { useMemo } from 'react';
import {
  useEnabledTokenPaths,
  useOrderedSets,
  useParticipatingTokenSets,
  useSetStatuses,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';
import {
  deriveEffectiveTokens,
  type EffectiveTokenEntry,
} from '../domain/effectiveTokens';

/** The panel list's Tokens under the active Themes and the Set filter. */
export function useEffectiveTokens(): readonly EffectiveTokenEntry[] {
  const orderedSets = useOrderedSets();
  const participating = useParticipatingTokenSets();
  const enabledPaths = useEnabledTokenPaths();
  const statuses = useSetStatuses();
  const { filterSetId } = useTokenSetFilter();
  return useMemo(
    () =>
      deriveEffectiveTokens({
        orderedSets,
        participating,
        enabledPaths,
        statuses,
        filterSetId,
      }),
    [orderedSets, participating, enabledPaths, statuses, filterSetId],
  );
}
