import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { AuthActionResult } from '../mutations/useAuthActions';
import type { AuthErrorView } from '../core/authErrors';
import { AuthAlert, AuthTextField } from '../components/AuthScreenFrame';

export interface SignInFormProps {
  readonly onSignIn: (input: {
    email: string;
    password: string;
  }) => Promise<AuthActionResult>;
  readonly onResendVerification: (email: string) => Promise<AuthActionResult>;
  readonly onForgotPassword: () => void;
}

/**
 * Presentation only: the actions arrive as callbacks and the form renders what they resolve to.
 * A successful sign-in needs no step of its own here — the session it opened is what switches
 * the product in.
 */
export function SignInForm({
  onSignIn,
  onResendVerification,
  onForgotPassword,
}: SignInFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    <form
      onSubmit={handleSubmit}
      aria-label='Sign in'
      className='flex flex-col gap-4'
    >
      <AuthTextField
        label='Email'
        type='email'
        autoComplete='email'
        placeholder='you@example.com'
        value={email}
        onChange={setEmail}
        disabled={pending}
      />
      <AuthTextField
        label='Password'
        type='password'
        autoComplete='current-password'
        value={password}
        onChange={setPassword}
        disabled={pending}
      />

      {error ? (
        <div className='flex flex-col items-start gap-2'>
          <AuthAlert>{error.message}</AuthAlert>
          {error.canResendVerification ? (
            <>
              <Button
                type='button'
                variant='ghost'
                onClick={handleResend}
                disabled={resendStatus === 'sending'}
              >
                {resendStatus === 'sent'
                  ? 'Confirmation email sent'
                  : 'Resend confirmation email'}
              </Button>
              {resendStatus === 'failed' ? (
                <AuthAlert>We couldn&apos;t send it. Try again.</AuthAlert>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      <Button
        type='button'
        variant='ghost'
        className='-mt-2 self-end text-app-menu underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink'
        onClick={onForgotPassword}
      >
        Forgot password?
      </Button>
      <Button
        type='submit'
        variant='primary'
        className='!h-10 text-title focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink'
        disabled={pending}
      >
        {pending ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
