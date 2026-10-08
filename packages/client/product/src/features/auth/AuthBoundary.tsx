import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Fragment, useSyncExternalStore, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useNavigation } from '@/navigation/RouterProvider';
import type { Route } from '@/navigation/routes';
import { useAuthServices } from './core/authServices';
import { SignInScreen } from './sign-in/SignInScreen';
import { SignUpScreen } from './sign-up/SignUpScreen';
import { CheckInboxScreen } from './check-inbox/CheckInboxScreen';
import { ConfirmScreen } from './confirm/ConfirmScreen';
import { ForgotPasswordScreen } from './forgot-password/ForgotPasswordScreen';
import { ResetPasswordScreen } from './reset-password/ResetPasswordScreen';

/**
 * The whole product sits behind this one boundary, and it is a SWITCH, not a navigation: it draws
 * the product or an auth screen for the address that is already there, and it never pushes or
 * replaces a history entry when the session changes. A redirect would put an entry on the stack
 * that Back has to undo — and, with the session unchanged, would redirect straight back.
 *
 * Signed out, the product's routes do not exist: an auth address draws its screen and anything
 * else draws sign-in, without leaving the address the visitor came for. Signed in, it is the auth
 * routes that do not exist — the product itself draws the dashboard for them.
 */
export function AuthBoundary({ children }: { readonly children: ReactNode }) {
  const { session } = useAuthServices();
  const { route } = useNavigation();
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );

  useMountEffect(() => {
    void session.bootstrap();
  });

  switch (snapshot.status) {
    case 'authenticated':
      // Every account owns its own catalog and document runtime. A direct
      // account switch must release the previous account's providers.
      return <Fragment key={snapshot.principal.userId}>{children}</Fragment>;
    case 'unauthenticated':
      return <AuthScreen route={route} />;
    case 'failed':
      return (
        <main className='auth-screen min-h-dvh bg-app-shell flex flex-col items-center justify-center gap-4 px-6'>
          <InlineNotice appearance='surface'
            severity='error'
            action={{
              label: 'Try again',
              onClick: () => void session.bootstrap(),
            }}
          >
            Crystal could not restore your session.
          </InlineNotice>
        </main>
      );
    case 'bootstrapping':
      return (
        <main className='auth-screen min-h-dvh bg-app-shell flex items-center justify-center'>
          <InlineNotice appearance='plain' severity='info'>Restoring your session…</InlineNotice>
        </main>
      );
  }
}

function AuthScreen({ route }: { readonly route: Route }) {
  switch (route.screen) {
    case 'sign-up':
      return <SignUpScreen />;
    case 'check-inbox':
      return <CheckInboxScreen email={route.email} />;
    case 'confirm':
      return <ConfirmScreen token={route.token} />;
    case 'forgot-password':
      return <ForgotPasswordScreen />;
    case 'reset-password':
      return <ResetPasswordScreen token={route.token} />;
    case 'sign-in':
      return <SignInScreen notice={route.notice} />;
    default:
      // A product address without a session: sign in, and the same address draws the product
      // once the session opens — nothing to remember, because nothing was navigated away.
      return <SignInScreen />;
  }
}
