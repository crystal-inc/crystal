import { useMutation } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { createHostedCatalogApi } from '../hostedCatalogApi';
import { useWorkspaceCatalogResourceCache } from '../queries/useWorkspaceCatalogResourceCache';

/** Moves a file to trash in whichever catalog holds it: the local one or the cloud one. */
export function useTrashWorkspaceMutation() {
  const { catalog, hosted, identity, mutationOptions } = useWorkspaceCatalog();
  const cache = useWorkspaceCatalogResourceCache();
  return useMutation({
    mutationFn: async (id: WorkspaceId) => {
      if (hosted?.version !== 2) {
        await catalog.trashWorkspace(id, identity.userId, Date.now());
        return;
      }
      const api = createHostedCatalogApi(
        hosted.scope,
        hosted.links.capture({ kind: 'workspace', id }),
      );
      await api.catalog.trash.move({ resource: { kind: 'workspace', id } });
      hosted.scope.assertActive();
      await cache.invalidate();
    },
    ...mutationOptions,
  });
}
