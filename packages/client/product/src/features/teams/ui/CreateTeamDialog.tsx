import { RESOURCE_NAME_MAX_LENGTH } from '@repo/api-contracts';
import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FormDialog } from '@/features/workspace-dashboard/shared/form-dialog';
import { useTeamActions } from '../mutations/useTeamActions';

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
    <FormDialog.Root
      ariaLabel='Create team'
      onClose={close}
      closeOnOutsideClick={!actions.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !actions.isPending)
          void actions.create(name.trim(), idempotencyKey).then((team) => {
            if (team) onClose();
          });
      }}
    >
      <FormDialog.Header
        title='Create team'
        onClose={close}
        closeDisabled={false}
      />
      <FormDialog.Body>
        <p className='text-label leading-relaxed text-foreground-muted'>
          A shared space for your team’s projects and files. Your personal
          Drafts stay separate.
        </p>
        <label htmlFor='create-team-name' className='text-label font-medium'>
          Team name
        </label>
        <input
          id='create-team-name'
          autoFocus
          required
          maxLength={RESOURCE_NAME_MAX_LENGTH}
          placeholder='e.g. Design studio'
          value={name}
          disabled={actions.isPending}
          onChange={(event) => {
            setName(event.target.value);
            setIdempotencyKey(crypto.randomUUID());
            actions.reset();
          }}
          className='h-10 w-full rounded-lg bg-app-control px-3 text-label outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent'
        />
        <p className='text-caption text-foreground-muted'>
          You’ll be the owner. Next, create a project and invite people to join.
        </p>
        {actions.error ? (
          <p role='alert' className='text-label text-red-500'>
            {actions.error}
          </p>
        ) : null}
      </FormDialog.Body>
      <FormDialog.Footer>
        <Button type='button' variant='ghost' onClick={close}>
          Cancel
        </Button>
        <Button
          type='submit'
          variant='primary'
          disabled={actions.isPending || !name.trim()}
        >
          {actions.isPending ? 'Creating…' : 'Create team'}
        </Button>
      </FormDialog.Footer>
    </FormDialog.Root>
  );
}
