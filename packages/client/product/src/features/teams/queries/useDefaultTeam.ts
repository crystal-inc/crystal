import { useCurrentTeam } from '@/features/workspace-catalog';
import { useTeams } from './useTeams';

/**
 * The team whose projects are meant where nothing names one: the current team, else the
 * person's first. Drafts is no team's, so opening it leaves none current, while the sidebar still
 * lists projects: whatever leads to them or reads them asks here, not `useCurrentTeam`.
 */
export function useDefaultTeam() {
  const current = useCurrentTeam();
  const teams = useTeams();
  const team = current.data ?? teams.data?.[0] ?? null;
  return {
    team,
    isPending: !team && (current.isPending || teams.isPending),
    isError: !team && (current.isError || teams.isError),
    refetch: () => Promise.all([current.refetch(), teams.refetch()]),
  };
}
