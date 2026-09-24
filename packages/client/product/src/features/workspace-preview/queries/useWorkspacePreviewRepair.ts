import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspacePreviewRuntime } from '../context/WorkspacePreviewRuntimeContext';
import { workspacePreviewQueryKeys } from './queryKeys';
import { debugWorkspacePreview } from '../debug';

export function useWorkspacePreviewRepair() {
  const queryClient = useQueryClient();
  const { generator, mutationOptions } = useWorkspacePreviewRuntime();
  return useMutation({
    mutationFn: async (workspaceId: WorkspaceId) => {
      if (!generator) {
        debugWorkspacePreview('repair.unavailable', { workspaceId });
        return;
      }
      debugWorkspacePreview('repair.start', { workspaceId });
      try {
        await generator.repair(workspaceId);
        debugWorkspacePreview('repair.complete', { workspaceId });
      } catch (error) {
        debugWorkspacePreview('repair.failed', {
          workspaceId,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
    onSettled: async (_data, _error, workspaceId) => {
      debugWorkspacePreview('repair.invalidate', { workspaceId });
      await queryClient.invalidateQueries({
        queryKey: workspacePreviewQueryKeys.workspace(workspaceId),
      });
    },
    ...mutationOptions,
  });
}
