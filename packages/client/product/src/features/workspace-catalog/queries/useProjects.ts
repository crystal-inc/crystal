import { useQuery } from '@tanstack/react-query';
import type { TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

export function useProjects(teamId: TeamId) {
  const { catalog, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    queryKey: workspaceCatalogQueryKeys.projects(teamId),
    queryFn: () => catalog.listProjects(teamId),
    ...queryOptions,
  });
}
