import { useProjectSettings } from './queries/useProjectSettings';
import { useProjectSettingsMutation } from './mutations/useProjectSettingsMutation';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';

import { useRef, useState } from 'react';

import { useMountEffect } from '@repo/shared/react';
import {
  type ProjectAccess,
  type ProjectRecord,
  RESOURCE_NAME_MAX_LENGTH,
  RESOURCE_DESCRIPTION_MAX_LENGTH,
} from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';

export function ProjectSettingsDialog({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose(): void;
}) {
  const { hosted } = useWorkspaceCatalog();
  const settings = useProjectSettings(projectId);
  const { query, active } = settings;
  return (
    <Dialog
      open
      onClose={onClose}
      ariaLabel='Project settings'
      className='w-[480px] max-w-[calc(100vw-32px)] p-5'
    >
      <header className='flex justify-between gap-4'>
        <h2 className='text-title font-semibold'>Project settings</h2>
        <Button onClick={onClose}>Close</Button>
      </header>
      {!active ? (
        <p>Project settings are unavailable for this session.</p>
      ) : query.isPending ? (
        <p role='status'>Loading project…</p>
      ) : query.isError ? (
        <p role='alert'>
          Project unavailable.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : (
        <SettingsForm
          key={`${hosted?.scope.key}:${query.data.revision}`}
          project={query.data}
          settings={settings}
          disabled={query.isFetching}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}
function SettingsForm({
  project,
  settings,
  disabled,
  onClose,
}: {
  project: ProjectRecord;
  settings: ReturnType<typeof useProjectSettings>;
  disabled: boolean;
  onClose(): void;
}) {
  const alive = useRef(true);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  });
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [position, setPosition] = useState('current');
  const [policy, setPolicy] = useState<ProjectAccess>(project.teamAccess);
  const mutation = useProjectSettingsMutation({
    project,
    name,
    description,
    position,
    readPosition: settings.readPosition,
    policy,
    alive,
    onClose,
  });
  const pending = disabled || mutation.isPending;
  const canEdit = project.capabilities.canEdit;
  const canPolicy = project.capabilities.canManageAccess;
  return (
    <form
      className='mt-4 space-y-3 text-label'
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && (canEdit || canPolicy))
          void mutation.mutateAsync().catch(() => undefined);
      }}
    >
      <label className='flex flex-col gap-1'>
        Project name
        <input
          className='rounded-lg bg-app-control p-2'
          value={name}
          disabled={!canEdit || pending}
          onChange={(e) => setName(e.target.value)}
          maxLength={RESOURCE_NAME_MAX_LENGTH}
          required
        />
      </label>
      <label className='flex flex-col gap-1'>
        Description
        <textarea
          className='rounded-lg bg-app-control p-2'
          value={description}
          disabled={!canEdit || pending}
          maxLength={RESOURCE_DESCRIPTION_MAX_LENGTH}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label className='flex flex-col gap-1'>
        Project position
        <select
          className='rounded-lg bg-app-control p-2'
          value={position}
          disabled={
            !canEdit ||
            pending ||
            settings.projects.isPending ||
            settings.projects.isError
          }
          onChange={(e) => setPosition(e.target.value)}
        >
          <option value='current'>Keep current position</option>
          <option value='first'>First</option>
          {settings.siblings.map((sibling) => (
            <option key={sibling.id} value={`after:${sibling.id}`}>
              After {sibling.name}
            </option>
          ))}
          <option value='last'>Last</option>
        </select>
      </label>
      <label className='flex flex-col gap-1'>
        Team default access
        <select
          className='rounded-lg bg-app-control p-2'
          value={policy}
          disabled={!canPolicy || pending}
          onChange={(e) => setPolicy(e.target.value as ProjectAccess)}
        >
          <option value='inherit'>Inherit team access</option>
          <option value='view'>Can view</option>
          <option value='invited-only'>Invited only</option>
        </select>
      </label>
      <p className='text-caption text-foreground-muted'>
        Team owners and administrators retain editing access, including to
        private projects.
      </p>
      {mutation.isError ? (
        <p role='alert'>
          Project changes could not be saved. Refresh the project and try again.{' '}
          <Button
            type='button'
            onClick={() => {
              void settings.query.refetch();
              void settings.projects.refetch();
            }}
          >
            Refresh project
          </Button>
        </p>
      ) : null}
      <Button
        variant='primary'
        type='submit'
        disabled={
          pending ||
          !name.trim() ||
          (!canEdit && (!canPolicy || policy === project.teamAccess))
        }
      >
        Save changes
      </Button>
    </form>
  );
}
