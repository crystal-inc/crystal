import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { useTrashTeam } from '../mutations/useTrashTeam';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useState } from 'react';

import { Button } from '@repo/ui-kit/buttons/Button';
import { Folder, Plus } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { CreateProjectDialog } from '@/features/workspace-dashboard/projects/create-project/CreateProjectDialog';
import { teamDisplayName } from './teamLabels';
import { TeamNavigation } from './TeamNavigation';

import { useTeamDetails } from '../queries/useTeams';
import { useTeamSelection } from '../queries/useTeamSelection';
import { TeamActivity } from '@/features/notifications/ui/TeamActivity';
import { ResourceTrashPage } from '@/features/workspace-dashboard/trash/ResourceTrashPage';

import { TeamSettings } from './TeamSettings';
import { type TeamId } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { useTeamRoute } from '../core/hooks/useTeamRoute';
export function TeamPage({
  teamId,
  section,
}: {
  teamId: TeamId;
  section?: string;
}) {
  return section === 'trash' ? (
    <ResourceTrashPage scope={{ teamId }} />
  ) : section ? (
    <TeamSettings teamId={teamId} section={section} />
  ) : (
    <TeamProjects teamId={teamId} />
  );
}

function TeamProjects({ teamId }: { teamId: TeamId }) {
  const { team, projects } = useTeamRoute(teamId);
  const { hosted } = useWorkspaceCatalog();
  const details = useTeamDetails(teamId);
  const { navigate, captureNavigation } = useNavigation();
  const selection = useTeamSelection();
  const [creating, setCreating] = useState<{
    navigate: ReturnType<typeof captureNavigation>;
  } | null>(null);
  const shared = hosted?.version === 2;
  const canCreate = shared ? !!details.data?.capabilities.canCreateChild : true;
  const canInvite = shared && !!details.data?.capabilities.canManageAccess;
  const checking =
    shared && (details.isPending || details.isFetching || details.isError);
  const visibleProjects = (projects.data ?? []).filter(
    (project) => project.trashedAt === null,
  );
  const create = () => setCreating({ navigate: captureNavigation() });
  const invite = () =>
    navigate({ screen: 'team-settings', teamId, section: 'invitations' });
  if (team.isPending) return <LoadingStatus label='Loading team' />;
  if (team.isError)
    return (
      <div role='alert' className='p-6'>
        Team could not load.{' '}
        <Button onClick={() => void team.refetch()}>Retry</Button>
      </div>
    );
  if (!team.data)
    return (
      <p role='alert' className='p-6'>
        This team is unavailable to your account.
      </p>
    );
  return (
    <section
      className='flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 sm:p-6'
      aria-label='Team projects'
    >
      <header className='flex flex-wrap items-start justify-between gap-4'>
        <div className='flex min-w-0 items-center gap-3'>
          <span
            aria-hidden='true'
            className='flex size-12 shrink-0 items-center justify-center rounded-xl bg-app-control text-title font-semibold'
          >
            {team.data.name.slice(0, 1).toUpperCase()}
          </span>
          <div className='min-w-0'>
            <p className='text-caption text-foreground-muted'>
              {shared
                ? 'Team'
                : hosted
                  ? 'Connected projects'
                  : 'Local projects'}
            </p>
            <h1 className='break-words text-title font-semibold'>
              {teamDisplayName(team.data)}
            </h1>
            <p className='mt-1 text-label text-foreground-muted'>
              {team.data.description ||
                (shared
                  ? 'Team → Projects → Files. Open a project to create and organize your team’s files.'
                  : 'Projects stored on this device.')}
            </p>
          </div>
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          {canInvite ? (
            <Button disabled={checking} onClick={invite}>
              Invite people
            </Button>
          ) : null}
          {canCreate ? (
            <Button variant='primary' disabled={checking} onClick={create}>
              <Plus size={14} aria-hidden='true' />
              New project
            </Button>
          ) : null}
        </div>
      </header>
      <TeamNavigation
        teamId={teamId}
        section='projects'
        canManage={canInvite}
        local={!shared}
      />
      {details.isError && shared ? (
        <p role='alert' className='text-label text-foreground-muted'>
          Team permissions could not load.{' '}
          <Button onClick={() => void details.refetch()}>
            Retry permissions
          </Button>
        </p>
      ) : null}
      {projects.isPending ? (
        <LoadingStatus label='Loading projects' />
      ) : projects.isError ? (
        <p role='alert'>
          Projects could not load.{' '}
          <Button onClick={() => void projects.refetch()}>Retry</Button>
        </p>
      ) : visibleProjects.length === 0 ? (
        <div className='flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-border px-6 py-12 text-center'>
          <span
            aria-hidden='true'
            className='mb-4 flex size-12 items-center justify-center rounded-xl bg-app-control text-foreground-muted'
          >
            <Folder size={23} />
          </span>
          <h2 className='text-title font-semibold'>Start with a project</h2>
          <p className='mt-2 max-w-sm text-label leading-relaxed text-foreground-muted'>
            {canCreate
              ? canInvite
                ? 'Create a project, then open it and choose New file. Invite people to work with your team.'
                : 'Create a project, then open it and choose New file. Files created there belong to this team.'
              : checking
                ? 'Checking what you can do in this team…'
                : 'Ask a team admin to create a project or give you edit access.'}
          </p>
          <div className='mt-5 flex flex-wrap justify-center gap-2'>
            {canCreate ? (
              <Button variant='primary' disabled={checking} onClick={create}>
                Create a project
              </Button>
            ) : null}
          </div>
          {shared ? (
            <p className='mt-5 text-caption text-foreground-muted'>
              Your personal Drafts stay separate from this team.
            </p>
          ) : null}
        </div>
      ) : (
        <section aria-label='Projects in this team'>
          <div className='mb-4 flex items-center justify-between'>
            <h2 className='text-label font-semibold'>Projects</h2>
            <span className='text-caption text-foreground-muted'>
              {visibleProjects.length}{' '}
              {visibleProjects.length === 1 ? 'project' : 'projects'}
            </span>
          </div>
          <ul className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'>
            {visibleProjects.map((project) => (
              <li key={project.id}>
                <button
                  className='flex min-h-28 w-full flex-col items-start gap-4 rounded-xl border border-border bg-app-control/40 p-4 text-left transition-colors hover:bg-app-control focus-visible:outline-2 focus-visible:outline-accent'
                  onClick={() =>
                    shared
                      ? navigate({ screen: 'project', projectId: project.id })
                      : selection.selectProject(teamId, project.id)
                  }
                >
                  <Folder
                    size={20}
                    aria-hidden='true'
                    className='text-foreground-muted'
                  />
                  <span className='break-words text-label font-medium'>
                    {project.name}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <TeamLifecycleActions teamId={teamId} />
      {creating ? (
        <CreateProjectDialog
          teamId={teamId}
          teamName={teamDisplayName(team.data)}
          onClose={() => setCreating(null)}
          onCreated={(projectId) => {
            if (shared) creating.navigate({ screen: 'project', projectId });
            else selection.selectProject(teamId, projectId, creating.navigate);
            setCreating(null);
          }}
        />
      ) : null}
    </section>
  );
}

function TeamLifecycleActions({ teamId }: { teamId: TeamId }) {
  const { hosted } = useWorkspaceCatalog();
  const details = useTeamDetails(teamId);
  const [panel, setPanel] = useState<'trash' | 'activity' | null>(null);
  const { mutation, element } = useTrashTeam(teamId);
  if (hosted?.version !== 2 || details.isError || !details.data) return null;
  return (
    <div className='space-y-3'>
      <div className='flex gap-2'>
        <Button
          disabled={details.isFetching}
          onClick={() => setPanel(panel === 'trash' ? null : 'trash')}
        >
          Team trash
        </Button>
        {details.data.role === 'owner' || details.data.role === 'admin' ? (
          <Button
            disabled={details.isFetching}
            onClick={() => setPanel(panel === 'activity' ? null : 'activity')}
          >
            Team activity
          </Button>
        ) : null}
        {details.data.capabilities.canTrash ? (
          <ContextMenu>
            <ContextMenu.ButtonTrigger
              label='More team actions'
              disabled={details.isFetching || mutation.isPending}
              className='rounded-lg px-3 py-1 text-label text-foreground-muted hover:bg-app-control focus-visible:outline-2 focus-visible:outline-accent'
            >
              More
            </ContextMenu.ButtonTrigger>
            <ContextMenu.Content>
              <ContextMenu.Item
                destructive
                onSelect={() =>
                  void mutation.mutateAsync().catch(() => undefined)
                }
              >
                Move team to trash
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu>
        ) : null}
      </div>
      {mutation.isError ? (
        <p role='alert'>Team could not be moved to trash. Try again.</p>
      ) : null}
      {panel === 'trash' ? <ResourceTrashPage scope={{ teamId }} /> : null}
      {panel === 'activity' &&
      (details.data.role === 'owner' || details.data.role === 'admin') ? (
        <TeamActivity teamId={teamId} />
      ) : null}
      {element}
    </div>
  );
}
