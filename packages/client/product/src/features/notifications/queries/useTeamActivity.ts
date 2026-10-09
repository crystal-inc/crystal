import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
  collectResourcePages,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
export function useTeamActivity(teamId: string) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['team-activity', hosted?.scope.key, teamId],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Activity unavailable');
      const items = await collectResourcePages((after) =>
        hosted.api.notifications.teamActivity(
          { teamId, page: { after, limit: 100 } },
          { signal },
        ),
      );
      hosted.scope.assertActive();
      return items;
    },
  });
  return { query, active };
}
