import type { TeamId } from '@repo/workspace';
import { useTeams } from '@/features/teams/queries/useTeams';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import {
  useCurrentTeam,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useCatalogNavigation } from '@/features/workspace-catalog';

export function ProjectBreadcrumbs({
  teamId,
  projectName,
}: {
  teamId: TeamId;
  projectName: string;
}) {
  const teams = useTeams();
  const current = useCurrentTeam();
  const { hosted } = useWorkspaceCatalog();
  const { navigate } = useCatalogNavigation();
  const team =
    teams.data?.find((entry) => entry.id === teamId) ??
    (hosted?.version !== 2 && current.data?.id === teamId
      ? current.data
      : null);
  return (
    <nav
      aria-label='Project location'
      className='mb-1 flex min-w-0 items-center gap-2 text-caption text-foreground-muted'
    >
      {team ? (
        <button
          type='button'
          className='truncate rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent'
          onClick={() => navigate({ screen: 'team', teamId })}
        >
          {teamDisplayName(team)}
        </button>
      ) : (
        <span>Shared project</span>
      )}
      <span aria-hidden='true'>/</span>
      <span className='truncate' aria-current='page'>
        {projectName}
      </span>
      <span aria-hidden='true'>/</span>
      <span>Files</span>
    </nav>
  );
}
