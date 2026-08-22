import { useMutation } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

interface RenameWorkspaceTokens {
  id: WorkspaceId;
  name: string;
}

export function useRenameWorkspaceMutation() {
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: ({ id, name }: RenameWorkspaceTokens) =>
      catalog.renameWorkspace({
        id,
        name,
        actorId: identity.userId,
        at: Date.now(),
      }),
    ...mutationOptions,
  });
}
