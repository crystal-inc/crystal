import { useMutation } from '@tanstack/react-query';
import type { WorkspaceLocation } from '@repo/workspace';
import { createWorkspace } from '../application/createWorkspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

export function useCreateWorkspaceMutation(location?: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: () => createWorkspace({ catalog, location }),
    ...mutationOptions,
  });
}
