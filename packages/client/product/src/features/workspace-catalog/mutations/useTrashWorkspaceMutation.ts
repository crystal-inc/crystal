import { useMutation } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { createHostedCatalogApi } from '../hostedCatalogApi';
import { useWorkspaceCatalogResourceCache } from '../queries/useWorkspaceCatalogResourceCache';

/**
 * Moves a file to trash in whichever catalog holds it: the local one or the cloud one. An agent
 * at work in a local file is stopped first; it could be working with no view of the file open.
 */
export function useTrashWorkspaceMutation() {
  const { catalog, hosted, identity, mutationOptions, origin } =
    useWorkspaceCatalog();
  const agent = useOptionalAgentSessionService();
  const cache = useWorkspaceCatalogResourceCache();
  return useMutation({
    mutationFn: async (id: WorkspaceId) => {
      if (hosted?.version !== 2) {
        if (origin?.kind === 'local')
          await agent?.work?.stopFile({
            documentId: id,
            libraryId: origin.libraryId,
          });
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
