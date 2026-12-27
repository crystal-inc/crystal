import { RESOURCE_NAME_MAX_LENGTH } from '@repo/api-contracts';
import { useState } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import { useTeamActions } from '../mutations/useTeamActions';
import { DIALOG_FIELD_CLASS } from '@/shared/components/form/fields';

export function CreateTeamDialog({ onClose }: { onClose(): void }) {
  const actions = useTeamActions('');
  const [name, setName] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const close = () => {
    actions.cancel();
    onClose();
  };
  return (
    <DashboardFormDialog
      title='Create team'
      hint='A shared space for your team’s projects and files. You’ll be its owner, and your personal Drafts stay separate.'
      onClose={close}
      closeOnOutsideClick={!actions.isPending}
      onSubmit={() => {
        if (name.trim() && !actions.isPending)
          void actions.create(name.trim(), idempotencyKey).then((team) => {
            if (team) onClose();
          });
      }}
      submit={
        <DashboardSubmitButton busy={actions.isPending} disabled={!name.trim()}>
          {actions.isPending ? 'Creating…' : 'Create team'}
        </DashboardSubmitButton>
      }
    >
      <input
        autoFocus
        required
        aria-label='Team name'
        placeholder='Team name'
        maxLength={RESOURCE_NAME_MAX_LENGTH}
        value={name}
        disabled={actions.isPending}
        onChange={(event) => {
          setName(event.target.value);
          setIdempotencyKey(crypto.randomUUID());
          actions.reset();
        }}
        className={DIALOG_FIELD_CLASS}
      />
      {actions.error ? (
        <InlineNotice appearance='surface' severity='error'>
          {actions.error}
        </InlineNotice>
      ) : null}
    </DashboardFormDialog>
  );
}
