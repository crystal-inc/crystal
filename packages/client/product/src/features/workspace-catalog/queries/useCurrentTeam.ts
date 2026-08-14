import { useQuery } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

interface UseCurrentTeamOptions {
  enabled?: boolean;
}

export function useCurrentTeam({ enabled = true }: UseCurrentTeamOptions = {}) {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();
  return useQuery({
    queryKey: workspaceCatalogQueryKeys.currentTeam(identity.userId),
    queryFn: () => catalog.getCurrentTeam(),
    ...queryOptions,
    enabled,
  });
}
