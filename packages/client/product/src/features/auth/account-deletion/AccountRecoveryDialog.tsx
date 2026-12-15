import { ACCOUNT_EMAIL_MAX_LENGTH } from '@repo/api-contracts';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { AuthTextField } from '@/features/auth/components/AuthScreenFrame';
import { useAccountRecoveryMutation } from '@/features/auth/mutations/useAccountRecoveryMutation';

export function AccountRecoveryDialog({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [deleteNow, setDeleteNow] = useState(false);
  const request = useAccountRecoveryMutation(
    email,
    deleteNow ? 'delete_now' : 'restore_account',
  );
  return (
    <Dialog
      open
      onClose={() => {
        if (!request.isPending) onClose();
      }}
      ariaLabel='Recover account'
      className='w-[min(420px,calc(100vw-32px))] p-6'
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={(event) => {
          event.preventDefault();
          if (!request.isPending) request.mutate();
        }}
      >
        <h2 className='text-title font-semibold text-foreground'>
          Recover account
        </h2>
        {request.isSuccess ? (
          <InlineNotice appearance='plain' severity='info'>
            If this account is still in its recovery period, we have sent a
            single-use link. Check your email.
          </InlineNotice>
        ) : (
          <>
            <p className='text-label text-foreground-muted'>
              You can restore an account within 30 days of scheduling deletion.
              We will send a link to its current email address.
            </p>
            <AuthTextField
              label='Email'
              type='email'
              autoComplete='email'
              maxLength={ACCOUNT_EMAIL_MAX_LENGTH}
              value={email}
              onChange={setEmail}
              disabled={request.isPending}
            />
            <label className='flex items-start gap-2 text-label text-foreground-secondary'>
              <input
                type='checkbox'
                checked={deleteNow}
                onChange={(event) => setDeleteNow(event.target.checked)}
                disabled={request.isPending}
              />
              <span>
                Request permanent deletion now instead of restoring the account.
                This cannot be undone after email confirmation.
              </span>
            </label>
            {request.isError ? (
              <InlineNotice appearance='surface' severity='error'>
                Couldn&apos;t send your request. Please try again.
              </InlineNotice>
            ) : null}
          </>
        )}
        <div className='flex justify-end gap-2'>
          <Button onClick={onClose} disabled={request.isPending}>
            {request.isSuccess ? 'Done' : 'Cancel'}
          </Button>
          {!request.isSuccess ? (
            <Button
              type='submit'
              variant={deleteNow ? 'destructive' : 'primary'}
              disabled={request.isPending}
            >
              {request.isPending
                ? 'Sending…'
                : deleteNow
                  ? 'Send permanent deletion link'
                  : 'Send recovery link'}
            </Button>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
