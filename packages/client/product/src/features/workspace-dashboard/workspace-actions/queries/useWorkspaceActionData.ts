import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
export function useWorkspaceActionData(workspaceId: string) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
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
  return { details, active };
}
