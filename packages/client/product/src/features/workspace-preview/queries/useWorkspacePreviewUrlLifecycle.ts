import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import type { WorkspacePreviewUrlRegistry } from '../storage/WorkspacePreviewUrlRegistry';
import { workspacePreviewQueryKeys } from './queryKeys';

/**
 * Tie object URLs and the query entries that name them to one lifetime.
 *
 * A preview view holds an object URL for as long as something can render it,
 * which is exactly as long as its query entry exists. Without this, the URLs,
 * and the JPEG blobs behind them, accumulate for every workspace scrolled past
 * and are released only when the whole provider unmounts.
 *
 * It holds the other way round too. The registry revokes every URL when its
 * runtime ends, while the query cache outlives the runtime: a reopened catalog
 * gets a new one under the same keys. An entry left behind would hand the next
 * card a dead URL, and never refetch it, since a view is stale only once its
 * manifest moves. Disconnecting therefore drops the entries.
 *
 * Returns a connector rather than subscribing directly, because the registry is
 * created by the effect that owns the runtime's lifetime.
 */
export function useWorkspacePreviewUrlLifecycle(): (
  registry: WorkspacePreviewUrlRegistry,
) => () => void {
  const queryClient = useQueryClient();
  return useCallback(
    (registry) => {
      const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'removed') return;
        const consumer = previewDetailConsumer(event.query.queryKey);
        if (consumer) registry.release(consumer);
      });
      return () => {
        unsubscribe();
        queryClient.removeQueries({ queryKey: workspacePreviewQueryKeys.all });
      };
    },
    [queryClient],
  );
}

function previewDetailConsumer(key: readonly unknown[]): string | null {
  const [namespace, scope, workspaceId, theme, accountScope] = key;
  const [detailNamespace, detailScope] = workspacePreviewQueryKeys.workspace(
    '' as WorkspaceId,
  );
  if (namespace !== detailNamespace || scope !== detailScope) return null;
  if (typeof workspaceId !== 'string') return null;
  if (theme !== 'light' && theme !== 'dark') return null;
  return workspacePreviewQueryKeys.consumer(
    workspaceId as WorkspaceId,
    theme,
    typeof accountScope === 'string' ? accountScope : undefined,
  );
}
