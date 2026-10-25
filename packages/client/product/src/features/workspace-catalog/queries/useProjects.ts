import { useQuery } from '@tanstack/react-query';
import type { TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

/** `null` disables the query — for callers whose team resolves asynchronously
 *  (the editor titlebar's breadcrumb), mirroring `useWorkspaceSummary`. */
export function useProjects(teamId: TeamId | null) {
  const { catalog, queryOptions, hosted, scopeKey } = useWorkspaceCatalog();
  return useQuery({
    queryKey: workspaceCatalogQueryKeys.projects(
      teamId,
      scopeKey ?? hosted?.scope.key,
    ),
    queryFn: () => catalog.listProjects(teamId as TeamId),
    ...queryOptions,
    enabled: teamId !== null,
  });
}
