import { ACCOUNT_EMAIL_MAX_LENGTH } from '@repo/api-contracts';
import { useState, type MutableRefObject } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { AccessLevel, ContentResourceRef } from '@repo/api-contracts';
import { useSharingActions } from '../mutations/useSharingActions';
export function ResourceInviteDialog({
  resource,
  onClose,
  canInvite = true,
  returnFocus,
}: {
  resource: ContentResourceRef;
  onClose(): void;
  canInvite?: boolean;
  returnFocus?: MutableRefObject<HTMLElement | null>;
}) {
  const actions = useSharingActions(resource);
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<AccessLevel>('view');
  const close = () => {
    actions.cancel();
    onClose();
  };
  return (
    <Dialog
      open
      onClose={close}
      ariaLabel='Invite to resource'
      returnFocus={returnFocus}
      className='w-[440px] max-w-[calc(100vw-32px)] p-5'
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={(event) => {
          event.preventDefault();
          if (!canInvite || actions.isPending) return;
          void actions.invite(email.trim(), level).then((value) => {
            if (value) onClose();
          });
        }}
      >
        <h2 className='text-title font-semibold'>
          Invite to {resource.kind === 'workspace' ? 'file' : 'project'}
        </h2>
        <p className='text-label text-foreground-muted'>
          They must sign in with this email and accept the invitation. This
          shares only this {resource.kind === 'workspace' ? 'file' : 'project'};
          it does not add them to the team.
        </p>
        <label className='flex flex-col gap-1 text-label'>
          Email address
          <input
            autoFocus
            required
            type='email'
            maxLength={ACCOUNT_EMAIL_MAX_LENGTH}
            value={email}
            disabled={actions.isPending}
            onChange={(event) => {
              setEmail(event.target.value);
              actions.reset();
            }}
            className='h-9 rounded-lg bg-app-control px-3'
          />
        </label>
        <label className='flex flex-col gap-1 text-label'>
          Access
          <select
            value={level}
            disabled={actions.isPending}
            onChange={(event) =>
              setLevel(event.target.value === 'edit' ? 'edit' : 'view')
            }
            className='h-9 rounded-lg bg-app-control px-3'
          >
            <option value='view'>Can view</option>
            <option value='edit'>Can edit</option>
          </select>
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
            // Refreshing authority blocks submission without retiring focus.
            aria-disabled={!canInvite || undefined}
            className='aria-disabled:cursor-not-allowed aria-disabled:opacity-40'
            disabled={actions.isPending || !email.trim()}
          >
            {actions.isPending ? 'Inviting…' : 'Send invitation'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
