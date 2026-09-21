import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../core/hooks/useAuthActions';
import type { AuthErrorView } from '../core/authErrors';
import {
  AuthAlert,
  AuthScreenFrame,
  AuthStatus,
  AuthTextField,
} from '../components/AuthScreenFrame';

/**
 * The same sentence whether or not the address has an account — the server answers both alike,
 * and this is shown for a SUCCESSFUL answer only. A failed one (no connection, too many attempts)
 * says nothing about the address, and confirming a sent link for it would leave someone waiting
 * for an email that never left.
 */
const CONFIRMATION_MESSAGE =
  'If an account uses that email, we sent a link to reset the password.';

export function ForgotPasswordScreen() {
  const { navigate } = useNavigation();
  const { forgotPassword } = useAuthActions();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<AuthErrorView | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await forgotPassword(email);
    setPending(false);
    if (result.ok) {
      setSubmitted(true);
      return;
    }
    setError(result.error);
  };

  const backToSignIn = (
    <Button
      type='button'
      variant='ghost'
      onClick={() => navigate({ screen: 'sign-in' })}
    >
      Back to sign in
    </Button>
  );

  if (submitted) {
    return (
      <AuthScreenFrame title='Check your inbox'>
        <AuthStatus>{CONFIRMATION_MESSAGE}</AuthStatus>
        {backToSignIn}
      </AuthScreenFrame>
    );
  }

  return (
    <AuthScreenFrame title='Forgot your password'>
      <form
        onSubmit={handleSubmit}
        aria-label='Forgot password'
        className='flex flex-col gap-3'
      >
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
          {pending ? 'Sending…' : 'Send reset link'}
        </Button>
      </form>
      {backToSignIn}
    </AuthScreenFrame>
  );
}
