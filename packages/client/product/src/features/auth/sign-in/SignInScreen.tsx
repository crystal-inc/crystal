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
  const { signIn, resendVerification, signInWithProvider } = useAuthActions();
  const providers = useAuthProviders();

  return (
    <AuthScreenFrame title='Sign in to Crystal'>
      {notice === 'password-changed' ? (
        <AuthStatus>Your password was changed. Sign in with it.</AuthStatus>
      ) : null}
      <SignInForm
        onSignIn={signIn}
        onResendVerification={resendVerification}
        onForgotPassword={() => navigate({ screen: 'forgot-password' })}
      />
      <ProviderSignIn
        providers={providers}
        signInWithProvider={signInWithProvider}
      />
      <Button
        type='button'
        variant='ghost'
        onClick={() => navigate({ screen: 'sign-up' })}
      >
        Create an account
      </Button>
    </AuthScreenFrame>
  );
}
