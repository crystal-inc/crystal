import { useOptionalWorkspacePreviewRuntime } from '../context/WorkspacePreviewRuntimeContext';
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import type { WorkspacePreviewView } from '../context/WorkspacePreviewRuntimeContext';
import { workspacePreviewQueryKeys } from './queryKeys';
import { useAppThemeStore } from '@/shared/stores/theme';

/**
 * Read an already-resolved preview view without subscribing to it.
 *
 * A cache hit skips the query function, so a consumer that reacts to the view
 * (for example by requesting a repair) needs this to cover the case where the
 * data landed before it mounted.
 */
export function useWorkspacePreviewSnapshot(
  workspaceId: WorkspaceId,
): () => WorkspacePreviewView | undefined {
  const scopeKey = useOptionalWorkspacePreviewRuntime()?.scopeKey;
  const queryClient = useQueryClient();
  const theme = useAppThemeStore((state) => state.theme);
  return useCallback(
    () =>
      queryClient.getQueryData<WorkspacePreviewView>(
        workspacePreviewQueryKeys.detail(workspaceId, theme, scopeKey),
      ),
    [queryClient, workspaceId, theme, scopeKey],
  );
}
