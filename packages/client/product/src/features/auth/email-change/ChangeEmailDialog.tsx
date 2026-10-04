import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { AuthTextField } from '@/features/auth/components/AuthScreenFrame';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createEmailChangeApi } from './emailChangeApi';

function errorMessage(error: unknown): string {
  const messages: Readonly<Record<string, string>> = {
    AUTH_REAUTH_REQUIRED: 'Check your current password and try again.',
    AUTH_EMAIL_UNCHANGED: 'Enter a different email address.',
    AUTH_EMAIL_INVALID: 'Enter a valid email address.',
    AUTH_EMAIL_UNAVAILABLE:
      'This email address is unavailable. Choose another address.',
    AUTH_TOO_MANY_ATTEMPTS: 'Too many attempts. Please try again later.',
    AUTH_EMAIL_CHANGE_COOLDOWN:
      'Please wait before requesting another email change.',
    AUTH_EMAIL_DELIVERY_FAILED:
      'Could not send the confirmation. Please wait a minute and try again.',
  };
  return (
    (error instanceof Error && messages[error.message]) ||
    'Could not request the email change. Please try again.'
  );
}
export function ChangeEmailDialog({
  currentEmail,
  onClose,
}: {
  currentEmail: string;
  onClose: () => void;
}) {
  const { session } = useAuthServices();
  const api = useMemo(() => createEmailChangeApi(session), [session]);
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const request = useMutation({
    gcTime: 0,
    retry: false,
    // No password-bearing mutation variables or results enter the query cache.
    mutationFn: async () => {
      const input = { newEmail, password };
      setPassword('');
      await api.request(input);
    },
  });
  return (
    <Dialog
      open
      onClose={() => {
        if (!request.isPending) onClose();
      }}
      ariaLabel='Change email'
      className='w-[min(420px,calc(100vw-32px))] p-6'
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={(event) => {
          event.preventDefault();
          if (!request.isPending && password && newEmail) request.mutate();
        }}
      >
        <h2 className='text-title font-semibold text-foreground'>
          Change email
        </h2>
        {request.isSuccess ? (
          <p role='status' className='text-label text-foreground-secondary'>
            Check your new email for a confirmation link. Your address changes
            only after confirmation. Other devices will be signed out; this
            session stays signed in.
          </p>
        ) : (
          <>
            <p className='text-label text-foreground-muted'>
              Current email:{' '}
              <span className='text-foreground-secondary'>{currentEmail}</span>
            </p>
            <p className='text-label text-foreground-muted'>
              We will send a confirmation link to your new address and notify
              your current address.
            </p>
            <AuthTextField
              label='New email'
              type='email'
              autoComplete='email'
              value={newEmail}
              onChange={setNewEmail}
              maxLength={512}
              disabled={request.isPending}
            />
            <AuthTextField
              label='Current password'
              type='password'
              autoComplete='current-password'
              value={password}
              onChange={setPassword}
              maxLength={1024}
              disabled={request.isPending}
            />
            {request.isError ? (
              <p role='alert' className='text-label text-danger'>
                {errorMessage(request.error)}
              </p>
            ) : null}
          </>
        )}
        <div className='flex justify-end gap-2'>
          <Button type='button' onClick={onClose} disabled={request.isPending}>
            {request.isSuccess ? 'Done' : 'Cancel'}
          </Button>
          {!request.isSuccess ? (
            <Button
              type='submit'
              variant='primary'
              disabled={request.isPending || !password || !newEmail}
            >
              {request.isPending ? 'Sending…' : 'Send confirmation email'}
            </Button>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
