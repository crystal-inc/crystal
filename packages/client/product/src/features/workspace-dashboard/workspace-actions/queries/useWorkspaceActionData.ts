import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';

/** What the account may do with a file, asked for once its card is `seen`. */
export function useWorkspaceActionData(workspaceId: string, seen: boolean) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const details = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['workspace-actions', hosted?.scope.key, workspaceId],
    enabled: active && seen,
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
