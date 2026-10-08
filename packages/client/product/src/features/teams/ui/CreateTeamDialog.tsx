import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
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
    <Dialog
      open
      onClose={close}
      ariaLabel='Create team'
      className='w-[440px] max-w-[calc(100vw-32px)] p-5'
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim())
            void actions.create(name.trim(), idempotencyKey).then((team) => {
              if (team) onClose();
            });
        }}
      >
        <h2 className='text-title font-medium'>Create team</h2>
        <p className='text-label text-foreground-muted'>
          An independent space for shared projects. Your personal Drafts stay
          private.
        </p>
        <label className='flex flex-col gap-1 text-label'>
          Team name
          <input
            autoFocus
            required
            maxLength={256}
            value={name}
            disabled={actions.isPending}
            onChange={(event) => {
              setName(event.target.value);
              setIdempotencyKey(crypto.randomUUID());
              actions.reset();
            }}
            className='h-9 rounded-lg bg-app-control px-3 outline-offset-2 focus-visible:outline-accent'
          />
        </label>
        {actions.error ? (
          <p role='alert' className='text-label'>
            {actions.error}
          </p>
        ) : null}
        <div className='flex justify-end gap-2'>
          <Button type='button' onClick={close}>
            Cancel
          </Button>
          <Button
            type='submit'
            variant='primary'
            disabled={actions.isPending || !name.trim()}
          >
            {actions.isPending ? 'Creating…' : 'Create team'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
