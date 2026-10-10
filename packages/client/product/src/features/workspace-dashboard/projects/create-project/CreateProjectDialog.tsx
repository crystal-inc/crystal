import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { ProjectId, TeamId } from '@repo/workspace';
import { useCreateProjectMutation } from '@/features/workspace-catalog';
import { FormDialog } from '../../shared/form-dialog';

interface CreateProjectDialogProps {
  teamId?: TeamId;
  onClose: () => void;
  onCreated: (projectId: ProjectId) => void;
}

export function CreateProjectDialog({
  teamId,
  onClose,
  onCreated,
}: CreateProjectDialogProps) {
  const [name, setName] = useState('');
  const createMutation = useCreateProjectMutation(teamId);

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
    <FormDialog.Root
      onClose={handleClose}
      ariaLabel='Create project'
      closeOnOutsideClick={!createMutation.isPending}
      onSubmit={handleSubmit}
    >
      <FormDialog.Header
        title='Create project'
        closeDisabled={createMutation.isPending}
        onClose={handleClose}
      />

      <FormDialog.Body>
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
          className='h-9 w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-title text-foreground outline-none transition-colors focus:border-foreground disabled:opacity-50'
        />
        {createMutation.isError ? (
          <p role='alert' className='text-section-label text-foreground-muted'>
            {createMutation.error instanceof Error &&
            createMutation.error.message === 'Project name is required.'
              ? createMutation.error.message
              : "Couldn't create project. Try again."}
          </p>
        ) : null}
      </FormDialog.Body>

      <FormDialog.Footer>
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
      </FormDialog.Footer>
    </FormDialog.Root>
  );
}
