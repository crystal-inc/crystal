import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { ProjectAccess, ProjectRecord } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
export function ProjectSettingsDialog({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose(): void;
}) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const query = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'project-settings',
      hosted?.scope.key,
      projectId,
    ],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Project unavailable');
      const result = await hosted.api.catalog.projects.get(
        { projectId },
        { signal },
      );
      hosted.scope.assertActive();
      return result;
    },
  });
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
          disabled={query.isFetching}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}
function SettingsForm({
  project,
  disabled,
  onClose,
}: {
  project: ProjectRecord;
  disabled: boolean;
  onClose(): void;
}) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useQueryClient();
  const alive = useRef(true);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  });
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [sortKey, setSortKey] = useState(project.sortKey);
  const [policy, setPolicy] = useState<ProjectAccess>(project.teamAccess);
  const mutation = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (!hosted) throw new Error('Project unavailable');
      hosted.scope.assertActive();
      const api = createHostedCatalogApi(
        hosted.scope,
        hosted.links.capture({ kind: 'project', id: project.id }),
      );
      await api.catalog.projects.update(
        {
          projectId: project.id,
          ...(project.capabilities.canEdit
            ? { name: name.trim(), description: description || null, sortKey }
            : {}),
          ...(project.capabilities.canManageAccess &&
          policy !== project.teamAccess
            ? { teamAccess: policy }
            : {}),
        },
        { signal: hosted.scope.signal },
      );
      hosted.scope.assertActive();
      if (alive.current) onClose();
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
      hosted.scope.assertActive();
    },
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
          maxLength={256}
          required
        />
      </label>
      <label className='flex flex-col gap-1'>
        Description
        <textarea
          className='rounded-lg bg-app-control p-2'
          value={description}
          disabled={!canEdit || pending}
          maxLength={2000}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label className='flex flex-col gap-1'>
        Sort order
        <input
          className='rounded-lg bg-app-control p-2'
          value={sortKey}
          disabled={!canEdit || pending}
          onChange={(e) => setSortKey(e.target.value)}
        />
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
        Team owners and administrators retain automatic viewing access.
      </p>
      {mutation.isError ? (
        <p role='alert'>
          Project changes could not be saved. Refresh the project and try again.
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
