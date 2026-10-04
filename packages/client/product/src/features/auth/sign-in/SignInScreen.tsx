import { useState } from 'react';
import { AccountRecoveryDialog } from '@/features/auth/account-deletion/AccountRecoveryDialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../mutations/useAuthActions';
import { useAuthProviders } from '../queries/useAuthProviders';
import { AuthScreenFrame, AuthStatus } from '../components/AuthScreenFrame';
import { ProviderSignIn } from './ProviderSignIn';
import { SignInForm } from './SignInForm';

/**
 * Sign-in wiring: the form, the providers the server publishes, and the ways out to sign-up and
 * recovery. It never navigates on success — the session the action opened is what switches the
 * product in, so there is one path to "signed in" and no history entry invented for it.
 */
export function SignInScreen({
  notice,
}: {
  readonly notice?: 'password-changed';
}) {
  const { navigate } = useNavigation();
  const [recovering, setRecovering] = useState(false);
  const { signIn, resendVerification, signInWithProvider } = useAuthActions();
  const providers = useAuthProviders();

  return (
    <AuthScreenFrame
      title='Welcome to Crystal'
      description='Sign in to your workspace.'
    >
      {notice === 'password-changed' ? (
        <AuthStatus>Your password was changed. Sign in with it.</AuthStatus>
      ) : null}
      {providers.length > 0 ? (
        <>
          <ProviderSignIn
            providers={providers}
            signInWithProvider={signInWithProvider}
          />
          <div className='flex items-center gap-3' aria-hidden='true'>
            <span className='h-px flex-1 bg-border' />
            <span className='text-label text-app-menu'>or</span>
            <span className='h-px flex-1 bg-border' />
          </div>
        </>
      ) : null}
      <SignInForm
        onSignIn={signIn}
        onResendVerification={resendVerification}
        onForgotPassword={() => navigate({ screen: 'forgot-password' })}
      />
      <div className='flex flex-wrap items-center justify-center gap-1 text-label text-app-menu'>
        <span>New to Crystal?</span>
        <Button
          type='button'
          variant='ghost'
          className='!text-app-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink'
          onClick={() => navigate({ screen: 'sign-up' })}
        >
          Create an account
        </Button>
      </div>
      <Button type='button' variant='ghost' onClick={() => setRecovering(true)}>
        Recover an account
      </Button>
      {recovering ? (
        <AccountRecoveryDialog onClose={() => setRecovering(false)} />
      ) : null}
    </AuthScreenFrame>
  );
}
