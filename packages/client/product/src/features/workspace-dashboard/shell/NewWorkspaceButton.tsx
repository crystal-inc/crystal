import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useState } from 'react';
import type { DashboardRoute } from '@/navigation/routes';
import type { ProjectId } from '@repo/workspace';
import {
  NewFileButton,
  PersonalFileButton,
  ProjectFileButton,
  type NewFileAppearance,
} from '../projects/CreateFileButton';
import { useProjectSummary } from '../projects/queries/useProjectSummary';
import { TeamFileDialog } from './TeamFileDialog';

/**
 * Creation lands where the reader is: the open project, or personal Drafts, from Drafts itself,
 * Home, and every page that is no location of its own (Recents, Shared with me). Only a team's
 * page asks for a project. The sidebar offers it on EVERY page, and the bar of every page that
 * lists files, in the same place, so nothing around it shifts between them.
 */
export function NewWorkspaceButton({
  route,
  appearance,
}: {
  route: DashboardRoute;
  appearance?: NewFileAppearance;
}) {
  const { identity, hosted } = useWorkspaceCatalog();
  const home =
    route.screen !== 'drafts' &&
    route.screen !== 'project' &&
    route.screen !== 'team' &&
    route.screen !== 'team-settings';
  if (home || route.screen === 'drafts')
    return (
      <div
        className={
          appearance === 'sidebar' || appearance === 'action'
            ? 'contents'
            : 'flex items-center'
        }
        aria-label='Create a personal file in Drafts'
      >
        <PersonalFileButton userId={identity.userId} appearance={appearance} />
      </div>
    );
  // In the bar and in the sidebar alike, a project page's New file lands in it.
  if (route.screen === 'project')
    return (
      <ProjectBarFileButton
        projectId={route.projectId}
        linkId={route.linkId}
        appearance={appearance}
      />
    );
  return (
    <TeamFileButton
      key={JSON.stringify([hosted?.scope.key, route.teamId])}
      teamId={route.teamId}
      appearance={appearance}
    />
  );
}
/** New file in the open project, in the bar's or the sidebar's shape like every other page's. */
function ProjectBarFileButton({
  projectId,
  linkId,
  appearance,
}: {
  projectId: ProjectId;
  linkId?: string;
  appearance?: NewFileAppearance;
}) {
  const project = useProjectSummary(projectId, linkId);
  // Only once the project says where files go: a placeholder swapped for the
  // real control would be a different button under the reader's hand.
  return project ? (
    <ProjectFileButton
      projectId={projectId}
      linkId={linkId}
      localTeamId={project.teamId}
      disabled={!project.canCreate || project.refreshing}
      appearance={appearance}
    />
  ) : null;
}

function TeamFileButton({
  teamId,
  appearance,
}: {
  teamId: import('@repo/workspace').TeamId;
  appearance?: NewFileAppearance;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <NewFileButton onClick={() => setOpen(true)} appearance={appearance} />
      {open ? (
        <TeamFileDialog teamId={teamId} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
