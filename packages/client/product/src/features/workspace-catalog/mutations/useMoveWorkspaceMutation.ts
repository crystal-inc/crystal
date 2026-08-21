import { useMutation } from '@tanstack/react-query';
import type { WorkspaceId, WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';

interface MoveWorkspaceTokens {
  id: WorkspaceId;
  location: WorkspaceLocation;
}

export function useMoveWorkspaceMutation() {
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: ({ id, location }: MoveWorkspaceTokens) =>
      catalog.moveWorkspace({
        id,
        location,
        actorId: identity.userId,
        at: Date.now(),
      }),
    ...mutationOptions,
  });
}
