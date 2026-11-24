import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { workspacePreviewQueryKeys } from './queryKeys';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';

/**
 * Refetch every mounted preview view. The repository publishes one durable
 * revision bump per manifest transition, so the fan-out stays coarse on
 * purpose — a card resolves its own reference from the refreshed manifest.
 */
export function useWorkspacePreviewInvalidation() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      invalidateQueriesIncludingInFlight(
        queryClient,
        workspacePreviewQueryKeys.all,
      ),
    [queryClient],
  );
}
