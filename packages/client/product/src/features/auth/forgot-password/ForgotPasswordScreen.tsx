import { useState, type FormEvent } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../mutations/useAuthActions';
import { useAuthDraft } from '../core/authDraft';
import type { AuthErrorView } from '../core/authErrors';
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
 * The same sentence whether or not the address has an account: the server answers both alike,
 * and this is shown for a SUCCESSFUL answer only. A failed one (no connection, too many attempts)
 * says nothing about the address, and confirming a sent link for it would leave someone waiting
 * for an email that never left.
 */
const CONFIRMATION_MESSAGE =
  'If an account uses that email, we sent a link to reset the password.';

export function ForgotPasswordScreen() {
  const { navigate } = useNavigation();
  const { forgotPassword } = useAuthActions();
  const { draft, change } = useAuthDraft();
  const { email = '' } = draft;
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

  const backToSignIn = (text: string) => (
    <AuthAltLink
      text={text}
      action='Log in'
      onClick={() => navigate({ screen: 'sign-in' })}
    />
  );

  if (submitted) {
    return (
      <AuthScreenFrame title='Check your inbox'>
        <AuthStatus>{CONFIRMATION_MESSAGE}</AuthStatus>
        {backToSignIn('Back to')}
      </AuthScreenFrame>
    );
  }

  return (
    <AuthScreenFrame
      title='Forgot your password?'
      description="Enter your email and we'll send you a reset link."
    >
      <AuthForm label='Forgot password' onSubmit={handleSubmit}>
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
          {pending ? 'Sending…' : 'Send reset link'}
        </AuthPrimaryButton>
      </AuthForm>
      {backToSignIn('Remember it?')}
    </AuthScreenFrame>
  );
}
