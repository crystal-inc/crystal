import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { PROFILE_DISPLAY_NAME_MAX_LENGTH } from '@repo/api-contracts';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../core/hooks/useAuthActions';
import type { AuthErrorView } from '../core/authErrors';
import {
  AuthAlert,
  AuthScreenFrame,
  AuthTextField,
} from '../components/AuthScreenFrame';

/**
 * An address and a name — deliberately NO password. The password is chosen on the confirmation
 * page by whoever opens the mailed link, so an account can only ever be claimed by the owner of
 * the mailbox, never by someone who merely typed its address first.
 *
 * The server answers a new and a taken address identically, so this screen does too: both go on
 * to "check your inbox". The only refusals it shows are the ones about the INPUT itself, which
 * the sender already knows, plus genuine failures (no connection, too many attempts) — those say
 * nothing about the address, and reporting a sent link for them would leave someone waiting for
 * an email that never left.
 */
export function SignUpScreen() {
  const { navigate } = useNavigation();
  const { register } = useAuthActions();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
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
      navigate({ screen: 'check-inbox', email });
      return;
    }
    setError(result.error);
  };

  return (
    <AuthScreenFrame title='Create your Crystal account'>
      <form
        onSubmit={handleSubmit}
        aria-label='Sign up'
        className='flex flex-col gap-3'
      >
        <AuthTextField
          label='Name'
          autoComplete='name'
          maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
          value={name}
          onChange={setName}
          disabled={pending}
        />
        <AuthTextField
          label='Email'
          type='email'
          autoComplete='email'
          value={email}
          onChange={setEmail}
          disabled={pending}
        />
        {error ? <AuthAlert>{error.message}</AuthAlert> : null}
        <Button type='submit' variant='primary' disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
      <Button
        type='button'
        variant='ghost'
        onClick={() => navigate({ screen: 'sign-in' })}
      >
        Already have an account? Sign in
      </Button>
    </AuthScreenFrame>
  );
}
