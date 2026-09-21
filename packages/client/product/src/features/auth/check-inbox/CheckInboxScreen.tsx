import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../core/hooks/useAuthActions';
import {
  AuthAlert,
  AuthScreenFrame,
  AuthStatus,
  AuthTextField,
} from '../components/AuthScreenFrame';

/**
 * One sentence whatever the server did with the address: it answers a pending, a confirmed and
 * an unknown address the same way, and a screen that phrased them differently would undo that.
 */
const SENT_AGAIN =
  'If that address is waiting to be confirmed, a new link is on its way.';

/**
 * Reached in-app right after sign-up, the only moment the address is known — it never goes into
 * the URL, where it would end up in history, logs and `Referer`. A cold load (a refresh, the
 * "send a new link" way out of an expired confirmation) therefore arrives without one and asks
 * for it: signing in cannot help here, because an unconfirmed account has no password yet.
 */
export function CheckInboxScreen({ email }: { readonly email?: string }) {
  const { navigate } = useNavigation();
  const { resendVerification } = useAuthActions();
  const [typedEmail, setTypedEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed'>(
    'idle',
  );

  const handleResend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'sending') return;
    setStatus('sending');
    const result = await resendVerification(email ?? typedEmail);
    setStatus(result.ok ? 'sent' : 'failed');
  };

  return (
    <AuthScreenFrame title='Check your inbox'>
      <p className='text-label text-foreground-muted'>
        {email
          ? `We sent a link to ${email}. Open it to choose your password.`
          : 'Open the link we emailed you to choose your password. To get a new one, enter your address.'}
      </p>
      <form
        onSubmit={handleResend}
        aria-label='Send the confirmation link again'
        className='flex flex-col gap-3'
      >
        {email ? null : (
          <AuthTextField
            label='Email'
            type='email'
            autoComplete='email'
            value={typedEmail}
            onChange={setTypedEmail}
            disabled={status === 'sending'}
          />
        )}
        <Button
          type='submit'
          variant={email ? 'ghost' : 'primary'}
          disabled={status === 'sending'}
        >
          Send again
        </Button>
      </form>
      {status === 'sent' ? <AuthStatus>{SENT_AGAIN}</AuthStatus> : null}
      {status === 'failed' ? (
        <AuthAlert>We couldn&apos;t send it. Try again.</AuthAlert>
      ) : null}
      <Button
        type='button'
        variant='ghost'
        onClick={() => navigate({ screen: 'sign-in' })}
      >
        Back to sign in
      </Button>
    </AuthScreenFrame>
  );
}
