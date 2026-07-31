import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspacePreviewRuntime } from '../context/WorkspacePreviewContext';
import { workspacePreviewQueryKeys } from './queryKeys';

export function useWorkspacePreviewRepair() {
  const queryClient = useQueryClient();
  const { generator, mutationOptions } = useWorkspacePreviewRuntime();
  return useMutation({
    mutationFn: (workspaceId: WorkspaceId) => generator.repair(workspaceId),
    onSettled: async (_data, _error, workspaceId) => {
      await queryClient.invalidateQueries({
        queryKey: workspacePreviewQueryKeys.detail(workspaceId),
      });
    },
    ...mutationOptions,
  });
}
