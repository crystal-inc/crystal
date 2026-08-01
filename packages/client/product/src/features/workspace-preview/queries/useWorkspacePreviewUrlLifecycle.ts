import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import type { WorkspacePreviewUrlRegistry } from '../storage/WorkspacePreviewUrlRegistry';
import { workspacePreviewQueryKeys } from './queryKeys';

/**
 * Tie object-URL lifetime to the query cache.
 *
 * A preview view holds an object URL for as long as something can render it,
 * which is exactly as long as its query entry exists. Without this, the URLs —
 * and the JPEG blobs behind them — accumulate for every workspace scrolled past
 * and are released only when the whole provider unmounts.
 *
 * Returns a connector rather than subscribing directly, because the registry is
 * created by the effect that owns the runtime's lifetime.
 */
export function useWorkspacePreviewUrlLifecycle(): (
  registry: WorkspacePreviewUrlRegistry,
) => () => void {
  const queryClient = useQueryClient();
  return useCallback(
    (registry) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'removed') return;
        const workspaceId = previewDetailWorkspaceId(event.query.queryKey);
        if (workspaceId) registry.release(workspaceId);
      }),
    [queryClient],
  );
}

function previewDetailWorkspaceId(key: readonly unknown[]): WorkspaceId | null {
  const [namespace, scope, workspaceId] = key;
  const [detailNamespace, detailScope] = workspacePreviewQueryKeys.detail(
    '' as WorkspaceId,
  );
  if (namespace !== detailNamespace || scope !== detailScope) return null;
  return typeof workspaceId === 'string' ? (workspaceId as WorkspaceId) : null;
}
