import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
  collectResourcePages,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import type { TrashEntry } from '@repo/api-contracts';
export function useResourceTrash(scope: 'personal' | { teamId: string }) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useWorkspaceCatalogResourceQuery<TrashEntry[]>({
    ...queryOptions,
    key: ['resource-trash', hosted?.scope.key, scope],
    enabled: active,
    refetchIntervalInBackground: true,
    refetchInterval: (query) => {
      if (!active || !query.state.data?.length) return false;
      const nextExpiry = Math.min(
        ...query.state.data.map((entry) => entry.expiresAt),
      );
      return Math.max(1000, Math.min(60_000, nextExpiry - Date.now()));
    },
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Trash unavailable');
      const items = await collectResourcePages((after) =>
        hosted.api.catalog.trash.list(
          {
            scope:
              scope === 'personal'
                ? { kind: 'personal' }
                : { kind: 'team', teamId: scope.teamId },
            page: { after, limit: 100 },
          },
          { signal },
        ),
      );
      hosted.scope.assertActive();
      return items;
    },
  });
  return { query, active };
}
