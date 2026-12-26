import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../mutations/useAuthActions';
import { useAuthProviders } from '../queries/useAuthProviders';
import {
  AuthAltLink,
  AuthDivider,
  AuthQuietLink,
  AuthScreenFrame,
  AuthStatus,
} from '../components/AuthScreenFrame';
import { ProviderSignIn } from './ProviderSignIn';
import { SignInForm } from './SignInForm';

/**
 * Sign-in wiring: the form, the providers the server publishes, and the ways out to sign-up and
 * password reset. It never navigates on success: the session the action opened is what switches
 * the product in, so there is one path to "signed in" and no history entry invented for it.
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
    <AuthScreenFrame title='Log in to Crystal'>
      <div className='flex w-full flex-col gap-3'>
        {notice === 'password-changed' ? (
          <AuthStatus>Your password was changed. Log in with it.</AuthStatus>
        ) : null}
        {providers.length > 0 ? (
          <>
            <ProviderSignIn
              providers={providers}
              signInWithProvider={signInWithProvider}
            />
            <AuthDivider />
          </>
        ) : null}
        <SignInForm
          onSignIn={signIn}
          onResendVerification={resendVerification}
        />
      </div>
      <div className='flex flex-col items-center gap-3'>
        <AuthAltLink
          text="Don't have an account?"
          action='Sign up'
          onClick={() => navigate({ screen: 'sign-up' })}
        />
        <AuthQuietLink onClick={() => navigate({ screen: 'forgot-password' })}>
          Forgot password?
        </AuthQuietLink>
      </div>
    </AuthScreenFrame>
  );
}
