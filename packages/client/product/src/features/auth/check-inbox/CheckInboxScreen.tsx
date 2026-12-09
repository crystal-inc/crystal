import { useState, type FormEvent } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../mutations/useAuthActions';
import {
  AuthAlert,
  AuthAltLink,
  AuthField,
  AuthForm,
  AuthPrimaryButton,
  AuthScreenFrame,
  AuthStatus,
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
 * Either way the address sits in the field, so "Send again" goes where the field says.
 */
export function CheckInboxScreen({
  email,
  name,
}: {
  readonly email?: string;
  /** The name sign-up was given, handed back to the form by "Change it". */
  readonly name?: string;
}) {
  const { navigate } = useNavigation();
  const { resendVerification } = useAuthActions();
  const [address, setAddress] = useState(email ?? '');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed'>(
    'idle',
  );

  const handleResend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'sending') return;
    setStatus('sending');
    const result = await resendVerification(address);
    setStatus(result.ok ? 'sent' : 'failed');
  };

  return (
    <AuthScreenFrame
      title='Check your inbox'
      description={
        email
          ? `We sent a link to ${email}. Open it to choose your password.`
          : 'Open the link we emailed you to choose your password. To get a new one, enter your address.'
      }
    >
      <AuthForm
        label='Send the confirmation link again'
        onSubmit={handleResend}
      >
        <AuthField
          label='Email'
          placeholder='Email'
          type='email'
          autoComplete='email'
          value={address}
          onChange={setAddress}
          // The address sign-up just used is fixed here; "Change it" is the way to another.
          // Only a cold load, which arrives without one, asks for it.
          disabled={!!email || status === 'sending'}
        />
        {status === 'sent' ? <AuthStatus>{SENT_AGAIN}</AuthStatus> : null}
        {status === 'failed' ? (
          <AuthAlert>We couldn&apos;t send it. Try again.</AuthAlert>
        ) : null}
        <AuthPrimaryButton disabled={status === 'sending'}>
          Send again
        </AuthPrimaryButton>
      </AuthForm>
      <AuthAltLink
        text='Wrong email?'
        action='Change it'
        onClick={() =>
          navigate({
            screen: 'sign-up',
            ...(name ? { name } : {}),
            ...(email ? { email } : {}),
          })
        }
      />
    </AuthScreenFrame>
  );
}
