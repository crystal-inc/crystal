import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { useTeamDetails } from '../queries/useTeams';
import { TeamActivity } from '@/features/notifications/ui/TeamActivity';
import { ResourceTrashPage } from '@/features/workspace-dashboard/trash/ResourceTrashPage';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { TeamSettings } from './TeamSettings';
import type { TeamId } from '@repo/workspace';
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
  const { navigate } = useNavigation();
  if (team.isPending)
    return (
      <p role='status' className='p-6'>
        Loading team…
      </p>
    );
  if (team.isError)
    return (
      <div role='alert' className='p-6'>
        Team could not load.{' '}
        <button onClick={() => void team.refetch()}>Retry</button>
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
      className='flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6'
      aria-label='Team projects'
    >
      <div>
        <p className='text-caption text-foreground-muted'>Independent team</p>
        <h1 className='text-title font-semibold'>{team.data.name}</h1>
        {team.data.description ? (
          <p className='text-label text-foreground-muted'>
            {team.data.description}
          </p>
        ) : null}
      </div>
      <button
        className='self-start rounded-lg px-2 py-1 text-label hover:bg-app-control focus-visible:outline-2 focus-visible:outline-accent'
        onClick={() =>
          navigate({ screen: 'team-settings', teamId, section: 'general' })
        }
      >
        Team settings
      </button>
      <TeamLifecycleActions teamId={teamId} />
      {projects.isPending ? (
        <p role='status'>Loading projects…</p>
      ) : projects.isError ? (
        <p role='alert'>
          Projects could not load.{' '}
          <button onClick={() => void projects.refetch()}>Retry</button>
        </p>
      ) : projects.data.length === 0 ? (
        <p className='text-label text-foreground-muted'>No projects yet.</p>
      ) : (
        <ul className='space-y-2'>
          {projects.data
            .filter((project) => project.trashedAt === null)
            .map((project) => (
              <li key={project.id}>
                <button
                  className='w-full rounded-lg bg-app-control p-3 text-left text-label focus-visible:outline-2 focus-visible:outline-accent'
                  onClick={() =>
                    navigate({ screen: 'project', projectId: project.id })
                  }
                >
                  {project.name}
                </button>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

function TeamLifecycleActions({ teamId }: { teamId: TeamId }) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const details = useTeamDetails(teamId);
  const client = useQueryClient();
  const { captureNavigation } = useNavigation();
  const [panel, setPanel] = useState<'trash' | 'activity' | null>(null);
  const { confirm, element } = useConfirmDialog();
  const mutation = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (!hosted) throw new Error('Team unavailable');
      const next = captureNavigation();
      if (
        !(await confirm({
          title: 'Move team to trash?',
          message:
            'The team, its projects and files will be unavailable. Only a team owner can restore the team within 30 days.',
          confirmLabel: 'Move team to trash',
          destructive: true,
        }))
      )
        return;
      hosted.scope.assertActive();
      await hosted.api.catalog.trash.move({
        resource: { kind: 'team', id: teamId },
      });
      hosted.scope.assertActive();
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
      hosted.scope.assertActive();
      next({ screen: 'team-settings', teamId, section: 'trash' });
    },
  });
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
          <Button
            disabled={details.isFetching || mutation.isPending}
            onClick={() => void mutation.mutateAsync().catch(() => undefined)}
          >
            Move team to trash
          </Button>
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
