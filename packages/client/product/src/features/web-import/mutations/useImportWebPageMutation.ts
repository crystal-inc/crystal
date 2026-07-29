import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { importWebPage } from '../core/importWebPage';

export function useImportWebPageMutation(location?: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (target: string) =>
      importWebPage(target, { catalog, location }),
    ...mutationOptions,
  });
}
