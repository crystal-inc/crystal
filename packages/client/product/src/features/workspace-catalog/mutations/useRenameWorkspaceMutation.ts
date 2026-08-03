import { useMutation } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

interface RenameWorkspaceVariables {
  id: WorkspaceId;
  name: string;
}

export function useRenameWorkspaceMutation() {
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: ({ id, name }: RenameWorkspaceVariables) =>
      catalog.renameWorkspace({
        id,
        name,
        actorId: identity.userId,
        at: Date.now(),
      }),
    ...mutationOptions,
  });
}
