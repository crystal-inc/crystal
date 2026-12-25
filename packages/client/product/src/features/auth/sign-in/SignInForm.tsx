import { useState, type FormEvent } from 'react';
import type { AuthActionResult } from '../mutations/useAuthActions';
import { useAuthDraft } from '../core/authDraft';
import type { AuthErrorView } from '../core/authErrors';
import {
  AuthAlert,
  AuthField,
  AuthForm,
  AuthPrimaryButton,
  AuthStatus,
} from '../components/AuthScreenFrame';

export interface SignInFormProps {
  readonly onSignIn: (input: {
    email: string;
    password: string;
  }) => Promise<AuthActionResult>;
  readonly onResendVerification: (email: string) => Promise<AuthActionResult>;
}

/**
 * The actions arrive as callbacks and the form renders what they resolve to.
 * A successful sign-in needs no step of its own here: the session it opened is what switches
 * the product in.
 */
export function SignInForm({
  onSignIn,
  onResendVerification,
}: SignInFormProps) {
  const { draft, change } = useAuthDraft();
  const { email = '', password = '' } = draft;
  // The address the LAST attempt used, not whatever is typed now: a resend must go to the account
  // that attempt was refused for, even if the field has been edited since.
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AuthErrorView | null>(null);
  const [resendStatus, setResendStatus] = useState<
    'idle' | 'sending' | 'sent' | 'failed'
  >('idle');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setResendStatus('idle');
    setSubmittedEmail(email);
    const result = await onSignIn({ email, password });
    setPending(false);
    setError(result.ok ? null : result.error);
  };

  const handleResend = async () => {
    if (resendStatus === 'sending') return;
    setResendStatus('sending');
    const result = await onResendVerification(submittedEmail);
    setResendStatus(result.ok ? 'sent' : 'failed');
  };

  return (
    <AuthForm label='Log in' onSubmit={handleSubmit}>
      <AuthField
        label='Email'
        placeholder='Email address'
        type='email'
        autoComplete='email'
        value={email}
        onChange={(next) => change({ email: next })}
        disabled={pending}
      />
      <AuthField
        label='Password'
        placeholder='Password'
        type='password'
        autoComplete='current-password'
        value={password}
        onChange={(next) => change({ password: next })}
        disabled={pending}
      />
      {error ? (
        <div className='flex flex-col items-start gap-2'>
          <AuthAlert>{error.message}</AuthAlert>
          {error.canResendVerification ? (
            resendStatus === 'sent' ? (
              <AuthStatus>Confirmation email sent.</AuthStatus>
            ) : (
              <button
                type='button'
                onClick={handleResend}
                disabled={resendStatus === 'sending'}
                className='text-[13px] leading-5 font-medium text-[var(--auth-text)] hover:underline hover:underline-offset-4 disabled:opacity-50'
              >
                Resend confirmation email
              </button>
            )
          ) : null}
          {resendStatus === 'failed' ? (
            <AuthAlert>We couldn&apos;t send it. Try again.</AuthAlert>
          ) : null}
        </div>
      ) : null}
      <AuthPrimaryButton disabled={pending}>
        {pending ? 'Logging in…' : 'Log in'}
      </AuthPrimaryButton>
    </AuthForm>
  );
}
