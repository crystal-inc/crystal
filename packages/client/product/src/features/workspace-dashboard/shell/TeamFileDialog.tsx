import { useState, type FormEvent } from 'react';
import type { Project, ProjectId, TeamId } from '@repo/workspace';
import { Select } from '@repo/ui-kit/inputs/Select';
import { Folder } from '@repo/ui-kit/icons';
import {
  useCatalogNavigation,
  useProjects,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useTeams } from '@/features/teams/queries/useTeams';
import {
  NewFileButton,
  PersonalFileButton,
  ProjectFileButton,
} from '../projects/CreateFileButton';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import {
  DASHBOARD_FIELD_CLASS,
  DASHBOARD_FIELD_LABEL_CLASS,
  DASHBOARD_FIELD_SURFACE_CLASS,
  DashboardDialog,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';

/** The file a new file is named until its author says otherwise. */
const DEFAULT_FILE_NAME = 'Untitled';

/** The location value that means the author's own Drafts rather than a project. */
const DRAFTS = 'drafts';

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
  const { identity } = useWorkspaceCatalog();
  const [name, setName] = useState(DEFAULT_FILE_NAME);
  const [chosen, setChosen] = useState<ProjectId | typeof DRAFTS | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const team = teams.data?.find((value) => value.id === teamId);
  const hostedTeam = team !== undefined && team.authority === 'hosted';
  const canCreateProject = !hostedTeam || team.capabilities.canCreateChild;
  const choices = (projects.data ?? []).filter(
    (value) => value.teamId === teamId && value.trashedAt === null,
  );
  const drafts = chosen === DRAFTS;
  const projectId = drafts
    ? null
    : (choices.find((value) => value.id === chosen)?.id ??
      defaultProjectId(choices));
  const ready =
    !projects.isPending && !projects.isFetching && !projects.isError;
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <DashboardDialog title='New file' busy={busy} onClose={onClose}>
      <form
        className='flex flex-col gap-4'
        onSubmit={(event: FormEvent) => event.preventDefault()}
      >
        <label className='flex flex-col gap-2'>
          <span className={DASHBOARD_FIELD_LABEL_CLASS}>
            Name
          </span>
          <input
            autoFocus
            value={name}
            disabled={busy}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setName(event.target.value)}
            className={DASHBOARD_FIELD_CLASS}
          />
        </label>

        <div className='flex flex-col gap-2'>
          <span
            id='new-file-project-label'
            className={DASHBOARD_FIELD_LABEL_CLASS}
          >
            Project
          </span>
          <Select
            aria-label='Project'
            menuSurface='toolbar'
            className={`${DASHBOARD_FIELD_SURFACE_CLASS} pl-3 pr-9`}
            leadingIcon={
              <Folder
                aria-hidden='true'
                size={16}
                strokeWidth={1.5}
                className='mr-1 text-[var(--dashboard-text-tertiary)]'
              />
            }
            chevronSize={16}
            options={[
              { value: DRAFTS, label: 'Drafts' },
              ...(choices.length > 0 ? [{ type: 'separator' as const }] : []),
              ...choices.map((value) => ({
                value: value.id,
                label: value.name,
              })),
            ]}
            value={drafts ? DRAFTS : (projectId ?? '')}
            placeholder={
              projects.isPending ? 'Loading projects…' : 'No projects yet'
            }
            disabled={!ready || busy}
            onChange={(value) =>
              setChosen(value === DRAFTS ? DRAFTS : (value as ProjectId))
            }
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
          ) : ready && choices.length === 0 && !drafts ? (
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
          {drafts ? (
            <PersonalFileButton
              userId={identity.userId}
              disabled={!ready}
              label={busy ? 'Creating…' : 'Create file'}
              onBusyChange={setBusy}
              name={name}
              submit
            />
          ) : projectId ? (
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
    </DashboardDialog>
  );
}
