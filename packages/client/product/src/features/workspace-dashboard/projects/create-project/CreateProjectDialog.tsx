import { messageForCode } from '@/shared/messageForCode';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { ProjectId, TeamId } from '@repo/workspace';
import { useCreateProjectMutation } from '@/features/workspace-catalog';
import { FormDialog } from '../../shared/form-dialog';
import { FORM_FIELD_CLASS, FormField } from '@/shared/components/form/fields';

interface CreateProjectDialogProps {
  teamId?: TeamId;
  teamName?: string;
  onClose: () => void;
  onCreated: (projectId: ProjectId) => void;
}

export function CreateProjectDialog({
  teamId,
  teamName,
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
        <p className='text-label leading-relaxed text-foreground-muted'>
          Create a project in {teamName ?? 'this team'}. New files in this
          project belong to the same team.
        </p>
        <FormField label='Project name'>
          <input
            autoFocus
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (createMutation.isError) createMutation.reset();
            }}
            disabled={createMutation.isPending}
            className={FORM_FIELD_CLASS}
          />
        </FormField>
        {createMutation.isError ? (
          <InlineNotice appearance='surface' severity='error'>
            {messageForCode(
              { 'Project name is required.': 'Project name is required.' },
              createMutation.error instanceof Error
                ? createMutation.error.message
                : undefined,
              "Couldn't create project. Try again.",
            )}
          </InlineNotice>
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
          {createMutation.isPending ? 'Creating…' : 'Create project'}
        </Button>
      </FormDialog.Footer>
    </FormDialog.Root>
  );
}
