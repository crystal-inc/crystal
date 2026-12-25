import { useState, type FormEvent } from 'react';
import { PROFILE_DISPLAY_NAME_MAX_LENGTH } from '@repo/api-contracts';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../mutations/useAuthActions';
import { useAuthProviders } from '../queries/useAuthProviders';
import { useAuthDraft } from '../core/authDraft';
import type { AuthErrorView } from '../core/authErrors';
import {
  AuthAlert,
  AuthAltLink,
  AuthDivider,
  AuthField,
  AuthForm,
  AuthPrimaryButton,
  AuthScreenFrame,
} from '../components/AuthScreenFrame';
import { ProviderSignIn } from '../sign-in/ProviderSignIn';

/**
 * An address and a name: deliberately NO password. The password is chosen on the confirmation
 * page by whoever opens the mailed link, so an account can only ever be claimed by the owner of
 * the mailbox, never by someone who merely typed its address first.
 *
 * The server answers a new and a taken address identically, so this screen does too: both go on
 * to "check your inbox". The only refusals it shows are the ones about the INPUT itself, which
 * the sender already knows, plus genuine failures (no connection, too many attempts). Those say
 * nothing about the address, and reporting a sent link for them would leave someone waiting for
 * an email that never left.
 *
 * A provider account needs no separate sign-up: the provider row starts the same flow sign-in
 * does, and the server creates the account on first use.
 */
export function SignUpScreen({
  name: initialName,
  email: initialEmail,
}: {
  /** What the form held before, handed back by check-inbox's "Change it". */
  readonly name?: string;
  readonly email?: string;
} = {}) {
  const { navigate } = useNavigation();
  const { register, signInWithProvider } = useAuthActions();
  const providers = useAuthProviders();
  const { draft, change } = useAuthDraft();
  const { email = initialEmail ?? '', name = initialName ?? '' } = draft;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AuthErrorView | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await register({ email, displayName: name });
    setPending(false);
    if (result.ok) {
      navigate({ screen: 'check-inbox', email, name });
      return;
    }
    setError(result.error);
  };

  return (
    <AuthScreenFrame
      title='Create your account'
      description='Free for individuals. No card needed.'
    >
      <div className='flex w-full flex-col gap-3'>
        {providers.length > 0 ? (
          <>
            <ProviderSignIn
              providers={providers}
              signInWithProvider={signInWithProvider}
            />
            <AuthDivider />
          </>
        ) : null}
        <AuthForm label='Sign up' onSubmit={handleSubmit}>
          <AuthField
            label='Full name'
            placeholder='Full name'
            autoComplete='name'
            maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
            value={name}
            onChange={(next) => change({ name: next })}
            disabled={pending}
          />
          <AuthField
            label='Email'
            placeholder='Email'
            type='email'
            autoComplete='email'
            value={email}
            onChange={(next) => change({ email: next })}
            disabled={pending}
          />
          {error ? <AuthAlert>{error.message}</AuthAlert> : null}
          <AuthPrimaryButton disabled={pending}>
            {pending ? 'Creating account…' : 'Create account'}
          </AuthPrimaryButton>
        </AuthForm>
      </div>
      <AuthAltLink
        text='Already have an account?'
        action='Log in'
        onClick={() => navigate({ screen: 'sign-in' })}
      />
    </AuthScreenFrame>
  );
}
