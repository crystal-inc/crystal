import { useQuery } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

interface UseTeamsOptions {
  enabled?: boolean;
}

/**
 * Every Team this catalog holds, in the port's stable order.
 *
 * Separate from `useCurrentTeam` because they answer different questions: one
 * is the Team in context, this is the set a chooser can offer.
 */
export function useTeams({ enabled = true }: UseTeamsOptions = {}) {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    queryKey: workspaceCatalogQueryKeys.teams(identity.userId),
    queryFn: () => catalog.listTeams(),
    ...queryOptions,
    enabled,
  });
}
