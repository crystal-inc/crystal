import { useQuery } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { currentTeamQuery } from './catalogQueries';

interface UseCurrentTeamOptions {
  enabled?: boolean;
}

export function useCurrentTeam({ enabled = true }: UseCurrentTeamOptions = {}) {
  return useQuery({ ...currentTeamQuery(useWorkspaceCatalog()), enabled });
}
