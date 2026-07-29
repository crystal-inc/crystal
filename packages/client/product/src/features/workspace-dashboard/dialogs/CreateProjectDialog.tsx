import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { X } from '@repo/ui-kit/icons';
import type { ProjectId } from '@repo/workspace';
import {
  createProject,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';

interface CreateProjectDialogProps {
  onClose: () => void;
  onCreated: (projectId: ProjectId) => void;
}

export function CreateProjectDialog({
  onClose,
  onCreated,
}: CreateProjectDialogProps) {
  const [name, setName] = useState('');
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  const createMutation = useMutation({
    ...mutationOptions,
    mutationFn: (projectName: string) =>
      createProject({ catalog, name: projectName }),
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createMutation.isPending) return;
    createMutation.mutate(name, { onSuccess: onCreated });
  };
  const handleClose = () => {
    if (createMutation.isPending) return;
    onClose();
  };

  return (
    <Dialog
      open
      onClose={handleClose}
      ariaLabel='Create project'
      closeOnOutsideClick={!createMutation.isPending}
      glass={false}
      className='w-[440px] max-w-[calc(100vw-2rem)] p-0'
    >
      <form onSubmit={handleSubmit}>
        <div className='flex items-center justify-between border-b border-[var(--panel-separator)] px-5 py-4'>
          <h2 className='text-title font-semibold text-foreground'>
            Create project
          </h2>
          <button
            type='button'
            onClick={handleClose}
            disabled={createMutation.isPending}
            aria-label='Close'
            className='rounded-md p-1 text-foreground-muted transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-40'
          >
            <X aria-hidden='true' size={15} />
          </button>
        </div>

        <div className='flex flex-col gap-2 px-5 py-4'>
          <label
            htmlFor='create-project-name'
            className='text-label text-foreground-muted'
          >
            Project name
          </label>
          <input
            id='create-project-name'
            autoFocus
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (createMutation.isError) createMutation.reset();
            }}
            disabled={createMutation.isPending}
            className='h-9 w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-title text-foreground outline-none transition-colors focus:border-primary disabled:opacity-50'
          />
          {createMutation.isError ? (
            <p
              role='alert'
              className='text-section-label text-foreground-muted'
            >
              {createMutation.error instanceof Error &&
              createMutation.error.message === 'Project name is required.'
                ? createMutation.error.message
                : "Couldn't create project. Try again."}
            </p>
          ) : null}
        </div>

        <div className='flex items-center justify-end gap-2 border-t border-[var(--panel-separator)] px-5 py-4'>
          <Button
            type='button'
            variant='ghost'
            onClick={handleClose}
            disabled={createMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type='submit'
            variant='primary'
            disabled={createMutation.isPending}
          >
            {createMutation.isPending ? 'Creating…' : 'Create'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
