import type { TeamId } from '@repo/workspace';
import { useProjects } from '@/features/workspace-catalog';
import { useTeams } from '../../queries/useTeams';
export function useTeamRoute(teamId: TeamId) {
  const teams = useTeams();
  const team = {
    ...teams,
    data: teams.data?.find((candidate) => candidate.id === teamId) ?? null,
  };
  const projects = useProjects(teamId);
  return { team, projects };
}
