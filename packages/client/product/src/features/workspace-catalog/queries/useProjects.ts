import { useQuery } from '@tanstack/react-query';
import type { TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { projectsQuery } from './catalogQueries';

/** `null` disables the query, for callers whose team resolves asynchronously
 *  (the editor titlebar's breadcrumb), mirroring `useWorkspaceSummary`. */
export function useProjects(teamId: TeamId | null) {
  return useQuery({
    ...projectsQuery(useWorkspaceCatalog(), teamId),
    enabled: teamId !== null,
  });
}
