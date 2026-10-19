import type { TeamId } from '@repo/workspace';
import {
  useWorkspaceCatalog,
  useProjects,
  useWorkspaceCatalogResourceQuery,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
export function useProjectSettings(projectId: string) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['project-settings', hosted?.scope.key, projectId],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Project unavailable');
      const result = await hosted.api.catalog.projects.get(
        { projectId },
        { signal },
      );
      hosted.scope.assertActive();
      return result;
    },
  });
  const projects = useProjects(
    active && query.data?.capabilities.canEdit && query.data.teamId
      ? (query.data.teamId as TeamId)
      : null,
  );
  const siblings =
    projects.data
      ?.filter(
        (p) =>
          p.id !== projectId &&
          p.trashedAt === null &&
          p.teamId === query.data?.teamId,
      )
      .toSorted((a, b) =>
        a.sortKey < b.sortKey
          ? -1
          : a.sortKey > b.sortKey
            ? 1
            : a.id.localeCompare(b.id),
      ) ?? [];
  const readPosition = async () => {
    if (!hosted) throw new Error('Project unavailable');
    hosted.scope.assertActive();
    const current = (await query.refetch({ throwOnError: true })).data;
    hosted.scope.assertActive();
    if (!current?.capabilities.canEdit || current.teamId !== query.data?.teamId)
      throw new Error('Project position is unavailable');
    const fresh = (await projects.refetch({ throwOnError: true })).data;
    hosted.scope.assertActive();
    if (!fresh) throw new Error('Project position is unavailable');
    return { project: current, projects: fresh };
  };
  return { query, active, projects, siblings, readPosition };
}
