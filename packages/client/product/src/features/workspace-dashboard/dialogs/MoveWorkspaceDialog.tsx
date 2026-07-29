import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { notify } from '@repo/ui-kit/feedback/notify';
import { X } from '@repo/ui-kit/icons';
import type { WorkspaceLocation, WorkspaceSummary } from '@repo/workspace';
import { useProjects, useWorkspaceCatalog } from '@/features/workspace-catalog';

interface MoveWorkspaceDialogProps {
  workspace: WorkspaceSummary;
  onClose: () => void;
}

interface Destination {
  key: string;
  label: string;
  description: string;
  location: WorkspaceLocation;
}

function shortProjectId(id: string): string {
  return id.slice(0, 8);
}

function locationsEqual(
  first: WorkspaceLocation,
  second: WorkspaceLocation,
): boolean {
  if (first.kind !== second.kind || first.teamId !== second.teamId)
    return false;
  return first.kind === 'draft'
    ? second.kind === 'draft' && first.ownerId === second.ownerId
    : second.kind === 'project' && first.projectId === second.projectId;
}

export function MoveWorkspaceDialog({
  workspace,
  onClose,
}: MoveWorkspaceDialogProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  const projects = useProjects(workspace.location.teamId);
  const draftLocation: WorkspaceLocation = {
    kind: 'draft',
    teamId: workspace.location.teamId,
    ownerId: identity.userId,
  };
  const availableProjects = (projects.data ?? []).filter(
    (project) =>
      project.teamId === workspace.location.teamId &&
      project.trashedAt === null,
  );
  const projectNameCounts = availableProjects.reduce<Map<string, number>>(
    (counts, project) => {
      counts.set(project.name, (counts.get(project.name) ?? 0) + 1);
      return counts;
    },
    new Map(),
  );
  const destinations: Destination[] = [
    {
      key: `draft:${workspace.location.teamId}:${identity.userId}`,
      label: 'Drafts',
      description: 'Personal space',
      location: draftLocation,
    },
    ...availableProjects.map(
      (project): Destination => ({
        key: `project:${project.id}`,
        label: project.name,
        description:
          projectNameCounts.get(project.name) === 1
            ? 'Project'
            : `Project · ${shortProjectId(project.id)}`,
        location: {
          kind: 'project',
          teamId: project.teamId,
          projectId: project.id,
        },
      }),
    ),
  ].filter(
    (destination) => !locationsEqual(destination.location, workspace.location),
  );
  const selected = destinations.find(
    (destination) => destination.key === selectedKey,
  );
  const moveMutation = useMutation({
    ...mutationOptions,
    mutationFn: (location: WorkspaceLocation) =>
      catalog.moveWorkspace({
        id: workspace.id,
        location,
        actorId: identity.userId,
        at: Date.now(),
      }),
  });
  const handleClose = () => {
    if (!moveMutation.isPending) onClose();
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || moveMutation.isPending) return;

    void moveMutation.mutateAsync(selected.location).then(
      () => {
        notify(`Moved ${workspace.name}.`);
        onClose();
      },
      () => undefined,
    );
  };

  return (
    <Dialog
      open
      onClose={handleClose}
      ariaLabel='Move workspace'
      closeOnOutsideClick={!moveMutation.isPending}
      glass={false}
      className='w-[440px] max-w-[calc(100vw-2rem)] p-0'
    >
      <form onSubmit={handleSubmit}>
        <div className='flex items-center justify-between border-b border-[var(--panel-separator)] px-5 py-4'>
          <h2 className='text-title font-semibold text-foreground'>
            Move workspace
          </h2>
          <button
            type='button'
            onClick={handleClose}
            disabled={moveMutation.isPending}
            aria-label='Close'
            className='rounded-md p-1 text-foreground-muted transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-40'
          >
            <X aria-hidden='true' size={15} />
          </button>
        </div>

        <fieldset
          disabled={moveMutation.isPending}
          className='flex max-h-72 flex-col gap-1 overflow-y-auto px-5 py-4'
        >
          <legend className='mb-2 text-label text-foreground-muted'>
            Destination
          </legend>
          {projects.isPending ? (
            <p
              role='status'
              className='text-section-label text-foreground-muted'
            >
              Loading destinations…
            </p>
          ) : projects.isError ? (
            <div className='flex items-center justify-between gap-3'>
              <p
                role='alert'
                className='text-section-label text-foreground-muted'
              >
                Couldn&apos;t load destinations.
              </p>
              <Button type='button' onClick={() => void projects.refetch()}>
                Retry
              </Button>
            </div>
          ) : destinations.length === 0 ? (
            <p className='text-section-label text-foreground-muted'>
              No other destinations are available.
            </p>
          ) : (
            destinations.map((destination) => (
              <label
                key={destination.key}
                className='flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-title text-foreground hover:bg-surface-hover'
              >
                <input
                  type='radio'
                  name='workspace-destination'
                  value={destination.key}
                  aria-label={`${destination.label}, ${destination.description}`}
                  checked={destination.key === selectedKey}
                  onChange={() => {
                    setSelectedKey(destination.key);
                    if (moveMutation.isError) moveMutation.reset();
                  }}
                />
                <span className='flex min-w-0 flex-col'>
                  <span className='truncate'>{destination.label}</span>
                  <span className='truncate text-section-label text-foreground-muted'>
                    {destination.description}
                  </span>
                </span>
              </label>
            ))
          )}
          {moveMutation.isError ? (
            <p
              role='alert'
              className='mt-2 text-section-label text-foreground-muted'
            >
              Couldn&apos;t move workspace. Try again.
            </p>
          ) : null}
        </fieldset>

        <div className='flex items-center justify-end gap-2 border-t border-[var(--panel-separator)] px-5 py-4'>
          <Button
            type='button'
            variant='ghost'
            onClick={handleClose}
            disabled={moveMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type='submit'
            variant='primary'
            disabled={
              !selected ||
              moveMutation.isPending ||
              projects.isPending ||
              projects.isError
            }
          >
            {moveMutation.isPending ? 'Moving…' : 'Move'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
