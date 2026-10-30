import { useState } from 'react';
import type { TeamId, Project } from '@repo/workspace';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProjects } from '@/features/workspace-catalog';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import { useTeams } from '@/features/teams/queries/useTeams';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { ProjectFileButton } from '../projects/CreateFileButton';

export function TeamFileDialog({
  teamId,
  onClose,
}: {
  teamId: TeamId;
  onClose(): void;
}) {
  const teams = useTeams();
  const projects = useProjects(teamId);
  const { navigate } = useCatalogNavigation();
  const [selected, setSelected] = useState<Pick<Project, 'id' | 'name'> | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const team = teams.data?.find((value) => value.id === teamId);
  const teamName = team ? teamDisplayName(team) : 'this team';
  const shared = team?.authority === 'hosted';
  const canCreateProject = !shared || team.capabilities.canCreateChild;
  const choices = (projects.data ?? []).filter(
    (value) => value.teamId === teamId && value.trashedAt === null,
  );
  const project = selected;
  const available = choices.some((value) => value.id === selected?.id);
  const ready =
    !projects.isPending && !projects.isFetching && !projects.isError;
  return (
    <Dialog
      open
      ariaLabel='New file'
      onClose={() => {
        if (!busy) onClose();
      }}
      closeOnOutsideClick={!busy}
      className='w-[440px] max-w-[calc(100vw-32px)] p-6'
    >
      <h2 className='text-title font-semibold'>New file</h2>
      <p className='mt-2 text-label text-foreground-muted'>
        Choose where this file belongs in {teamName}.
      </p>
      <p className='mt-5 text-caption text-foreground-muted'>
        {shared ? 'Team' : 'Location'}
      </p>
      <p className='mt-1 text-label font-medium'>{teamName}</p>
      <label
        htmlFor='new-file-project'
        className='mb-2 mt-5 block text-label font-medium'
      >
        Project
      </label>
      <select
        id='new-file-project'
        className='h-10 w-full rounded-lg bg-app-control px-3 text-label'
        value={selected?.id ?? ''}
        disabled={!ready || busy}
        onChange={(event) =>
          setSelected(
            choices.find((value) => value.id === event.target.value) ?? null,
          )
        }
      >
        <option value=''>Choose a project…</option>
        {selected && !available ? (
          <option value={selected.id} disabled>
            {selected.name} (unavailable)
          </option>
        ) : null}
        {choices.map((value) => (
          <option key={value.id} value={value.id}>
            {value.name}
          </option>
        ))}
      </select>
      {projects.isPending ? (
        <p role='status' className='mt-3 text-label'>
          Loading projects…
        </p>
      ) : projects.isError ? (
        <p role='alert' className='mt-3 text-label'>
          Projects could not load.{' '}
          <Button onClick={() => void projects.refetch()}>Retry</Button>
        </p>
      ) : choices.length === 0 ? (
        <div className='mt-3 text-label text-foreground-muted'>
          {canCreateProject
            ? 'Create a project first, then add files inside it.'
            : 'Ask a team admin to create a project or give you edit access.'}
          <Button
            onClick={() => {
              onClose();
              navigate({ screen: 'team', teamId });
            }}
          >
            Go to team projects
          </Button>
        </div>
      ) : null}
      {selected && !available && ready ? (
        <p role='alert' className='mt-3 text-label'>
          This project is no longer available. Choose another project.
        </p>
      ) : null}
      <p className='mt-4 text-caption text-foreground-muted'>
        {project
          ? `${teamName} / ${project.name} / New file`
          : 'The file will be saved in the project you choose. Personal Drafts stay separate.'}
      </p>
      <div className='mt-6 flex flex-wrap items-center justify-end gap-2'>
        <Button variant='ghost' disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {project ? (
          <ProjectFileButton
            key={project.id}
            projectId={project.id}
            localTeamId={teamId}
            expectedTeamId={teamId}
            disabled={!ready || !available}
            label={busy ? 'Creating…' : 'Create file'}
            onBusyChange={setBusy}
          />
        ) : (
          <Button variant='primary' disabled>
            Create file
          </Button>
        )}
      </div>
    </Dialog>
  );
}
