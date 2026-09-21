import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../core/hooks/useAuthActions';
import { useAuthProviders } from '../core/hooks/useAuthProviders';
import { AuthScreenFrame, AuthStatus } from '../components/AuthScreenFrame';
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
  const { signIn, resendVerification } = useAuthActions();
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
      {providers.length > 0 ? (
        <div className='flex flex-col gap-2'>
          {providers.map((provider) => (
            // A plain link to the server's own start URL: the provider flow is a full-page
            // redirect the server drives, and it returns with the session cookie already set.
            <a
              key={provider.provider}
              href={provider.startUrl}
              className='inline-flex h-[30px] items-center justify-center rounded-md bg-[var(--panel-input-bg)] px-2 text-label font-medium text-foreground transition-colors hover:bg-surface-hover'
            >
              Continue with {provider.displayName}
            </a>
          ))}
        </div>
      ) : null}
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
