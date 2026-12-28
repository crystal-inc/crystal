import { messageForCode } from '@/shared/messageForCode';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useState } from 'react';
import type { ProjectId, TeamId } from '@repo/workspace';
import { useCreateProjectMutation } from '@/features/workspace-catalog';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import { DIALOG_FIELD_CLASS } from '@/shared/components/form/fields';

interface CreateProjectDialogProps {
  teamId?: TeamId;
  /** Named in the dialog when there is a choice of teams the project could be in. */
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

  const creating = createMutation.isPending;

  return (
    <DashboardFormDialog
      title='New project'
      aside={
        teamName ? <span className='truncate'>In {teamName}</span> : undefined
      }
      busy={creating}
      onClose={onClose}
      onSubmit={() => {
        if (!creating) createMutation.mutate(name, { onSuccess: onCreated });
      }}
      submit={
        <DashboardSubmitButton busy={creating} disabled={!name.trim()}>
          {creating ? 'Creating…' : 'Create project'}
        </DashboardSubmitButton>
      }
    >
      <input
        autoFocus
        aria-label='Project name'
        placeholder='Project name'
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          if (createMutation.isError) createMutation.reset();
        }}
        disabled={creating}
        className={DIALOG_FIELD_CLASS}
      />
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
    </DashboardFormDialog>
  );
}
