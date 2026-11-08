import { useState, type CSSProperties, type FormEvent } from 'react';
import type { Project, ProjectId, TeamId } from '@repo/workspace';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Select } from '@repo/ui-kit/inputs/Select';
import { Folder, X } from '@repo/ui-kit/icons';
import { useProjects } from '@/features/workspace-catalog';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { useTeams } from '@/features/teams/queries/useTeams';
import { NewFileButton, ProjectFileButton } from '../projects/CreateFileButton';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';

/** The file a new file is named until its author says otherwise. */
const DEFAULT_FILE_NAME = 'Untitled';

/**
 * The dialog's own palette: the dashboard's design tokens (it renders in a portal, outside the
 * dashboard's scope), the raised shadow, and the input fill the shared Select reads.
 */
const DIALOG_STYLE: CSSProperties & Record<'--panel-input-bg', string> = {
  background: 'var(--dashboard-raised)',
  borderRadius: 16,
  boxShadow: 'var(--dashboard-shadow-raised)',
  '--panel-input-bg': 'var(--dashboard-bg-app)',
};

const FIELD_CLASS =
  'h-9 w-full rounded-[8px] bg-[var(--dashboard-bg-app)] px-3 text-[13px] leading-5 text-[var(--dashboard-text)] outline-none transition-shadow focus:ring-2 focus:ring-[var(--dashboard-text)]/20';

/**
 * The project a new file goes to when its author picks none: the team's first project — the one
 * a local library is seeded with ("Default's project") — so creating a file never asks first.
 */
export function defaultProjectId(
  projects: readonly Pick<Project, 'id' | 'createdAt' | 'sortKey'>[],
): ProjectId | null {
  const first = [...projects].sort(
    (a, b) => a.createdAt - b.createdAt || a.sortKey.localeCompare(b.sortKey),
  )[0];
  return first?.id ?? null;
}

/**
 * New file in a team: a name, already filled in, and the project it lands in, already chosen.
 * Enter creates it.
 */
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
  const [name, setName] = useState(DEFAULT_FILE_NAME);
  const [chosen, setChosen] = useState<ProjectId | null>(null);
  const [busy, setBusy] = useState(false);
  const team = teams.data?.find((value) => value.id === teamId);
  const hostedTeam = team !== undefined && team.authority === 'hosted';
  const canCreateProject = !hostedTeam || team.capabilities.canCreateChild;
  const choices = (projects.data ?? []).filter(
    (value) => value.teamId === teamId && value.trashedAt === null,
  );
  const projectId =
    choices.find((value) => value.id === chosen)?.id ??
    defaultProjectId(choices);
  const ready =
    !projects.isPending && !projects.isFetching && !projects.isError;
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Dialog
      open
      ariaLabel='New file'
      onClose={close}
      closeOnOutsideClick={!busy}
      surface='bare'
      className='dashboard-surface w-[400px] max-w-[calc(100vw-32px)] p-5'
      style={DIALOG_STYLE}
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={(event: FormEvent) => event.preventDefault()}
      >
        <div className='flex h-7 items-center gap-2'>
          <h2 className='min-w-0 flex-1 text-[14px] font-semibold leading-5 tracking-[-0.01em] text-[var(--dashboard-text)]'>
            New file
          </h2>
          <button
            type='button'
            aria-label='Close'
            disabled={busy}
            onClick={close}
            className='flex size-7 items-center justify-center rounded-[6px] text-[var(--dashboard-text-tertiary)] transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-50'
          >
            <X aria-hidden='true' size={16} strokeWidth={1.5} />
          </button>
        </div>

        <label className='flex flex-col gap-2'>
          <span className='text-[12px] font-medium leading-4 text-[var(--dashboard-text-secondary)]'>
            Name
          </span>
          <input
            autoFocus
            value={name}
            disabled={busy}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setName(event.target.value)}
            className={FIELD_CLASS}
          />
        </label>

        <div className='flex flex-col gap-2'>
          <span
            id='new-file-project-label'
            className='text-[12px] font-medium leading-4 text-[var(--dashboard-text-secondary)]'
          >
            Project
          </span>
          <Select
            aria-label='Project'
            className='h-9 w-full rounded-[8px] pl-3 pr-9 text-[13px] leading-5 text-[var(--dashboard-text)]'
            leadingIcon={
              <Folder
                aria-hidden='true'
                size={16}
                strokeWidth={1.5}
                className='mr-1 text-[var(--dashboard-text-tertiary)]'
              />
            }
            chevronSize={16}
            options={choices.map((value) => ({
              value: value.id,
              label: value.name,
            }))}
            value={projectId ?? ''}
            placeholder={
              projects.isPending ? 'Loading projects…' : 'No projects yet'
            }
            disabled={!ready || busy || choices.length === 0}
            onChange={(value) => setChosen(value as ProjectId)}
          />
          {projects.isError ? (
            <p
              role='alert'
              className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'
            >
              Projects could not load.{' '}
              <button
                type='button'
                className='underline'
                onClick={() => void projects.refetch()}
              >
                Retry
              </button>
            </p>
          ) : ready && choices.length === 0 ? (
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {canCreateProject
                ? 'Create a project first, then add files inside it. '
                : 'Ask a team admin to create a project or give you edit access. '}
              <button
                type='button'
                className='underline'
                onClick={() => {
                  onClose();
                  navigate({ screen: 'team', teamId });
                }}
              >
                Go to team projects
              </button>
            </p>
          ) : null}
        </div>

        <div className='flex flex-wrap items-center justify-end gap-2 pt-1'>
          <button
            type='button'
            disabled={busy}
            onClick={close}
            className={SURFACE_BUTTON_CLASS}
            style={SURFACE_BUTTON_STYLE}
          >
            Cancel
          </button>
          {projectId ? (
            <ProjectFileButton
              key={projectId}
              projectId={projectId}
              localTeamId={teamId}
              expectedTeamId={teamId}
              disabled={!ready}
              label={busy ? 'Creating…' : 'Create file'}
              onBusyChange={setBusy}
              name={name}
              submit
            />
          ) : (
            <NewFileButton disabled label='Create file' submit />
          )}
        </div>
      </form>
    </Dialog>
  );
}
