import { useState, type ReactNode } from 'react';
import type { TeamId } from '@repo/workspace';
import {
  useCatalogNavigation,
  useCurrentTeam,
} from '@/features/workspace-catalog';
import { useTeamSelection } from '@/features/teams/queries/useTeamSelection';
import { useTeams } from '@/features/teams/queries/useTeams';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import { CreateProjectDialog } from './CreateProjectDialog';

export interface ProjectCreationTeam {
  readonly teamId: TeamId;
  readonly teamName: string;
  /** A team in the local library rather than on the server. */
  readonly local: boolean;
}

/**
 * Where a new project goes when the person has not opened a team: the current team, else their
 * first. `null` while teams load, or when the account may not create projects there.
 */
export function useProjectCreationTeam(): ProjectCreationTeam | null {
  const current = useCurrentTeam();
  const teams = useTeams();
  const team = current.data ?? teams.data?.[0];
  if (!team) return null;
  const hosted = 'authority' in team && team.authority === 'hosted';
  if (hosted && !team.capabilities.canCreateChild) return null;
  return { teamId: team.id, teamName: teamDisplayName(team), local: !hosted };
}

/**
 * Starting a project, whatever the control that starts it looks like: the control gets `start`,
 * this owns the dialog and lands on the new project; selected in the local library, or opened
 * on the server.
 */
export function CreateProjectAction({
  teamId,
  teamName,
  local,
  children,
}: ProjectCreationTeam & {
  readonly children: (start: () => void) => ReactNode;
}) {
  const { captureNavigation } = useCatalogNavigation();
  const selection = useTeamSelection();
  const [intent, setIntent] = useState<{
    navigate: ReturnType<typeof captureNavigation>;
  } | null>(null);

  return (
    <>
      {children(() => setIntent({ navigate: captureNavigation() }))}
      {intent ? (
        <CreateProjectDialog
          teamId={teamId}
          // The local library is one place, with nothing to tell it from.
          teamName={local ? undefined : teamName}
          onClose={() => setIntent(null)}
          onCreated={(projectId) => {
            setIntent(null);
            if (local)
              selection.selectProject(teamId, projectId, intent.navigate);
            else intent.navigate({ screen: 'project', projectId });
          }}
        />
      ) : null}
    </>
  );
}
