import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceCache,
  createHostedCatalogApi,
} from '@/features/workspace-catalog';
import { useMutation } from '@tanstack/react-query';
export function useWorkspaceFavorite(workspaceId: string, favorite: boolean) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const favoriteMutation = useMutation({
    ...mutationOptions,
    mutationFn: async () => {
      if (!hosted) throw new Error('Favorites unavailable');
      const api = createHostedCatalogApi(
        hosted.scope,
        hosted.links.capture({ kind: 'workspace', id: workspaceId }),
      );
      await api.catalog.favorites.set({
        workspaceId: workspaceId,
        favorite: !favorite,
      });
      hosted.scope.assertActive();
      await client.invalidate();
    },
  });
  return favoriteMutation;
}
