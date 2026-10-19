import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
export function useWorkspaceActionData(workspaceId: string) {
  const { hosted, catalog, identity, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const details = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['workspace-actions', hosted?.scope.key, workspaceId],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Workspace unavailable');
      const value = await hosted.api.catalog.workspaces.get(
        { workspaceId: workspaceId },
        { signal },
      );
      hosted.scope.assertActive();
      return value;
    },
  });
  const favorites = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['action-favorites', hosted?.scope.key ?? identity.userId],
    queryFn: () =>
      catalog.listWorkspaces({ kind: 'favorites', userId: identity.userId }),
  });
  const favorite =
    favorites.data?.some((item) => item.id === workspaceId) ?? false;

  return { details, favorites, favorite, active };
}
