import { useMutation } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

export function useTrashWorkspaceMutation() {
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (id: WorkspaceId) =>
      catalog.trashWorkspace(id, identity.userId, Date.now()),
    ...mutationOptions,
  });
}
