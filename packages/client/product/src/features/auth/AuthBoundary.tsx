import { LoadingScreen } from '@/shared/app-shell/layouts/LoadingScreen';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  Fragment,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { useMountEffect } from '@repo/shared/react';
import { useNavigation } from '@/navigation/RouterProvider';
import { isAuthRoute, type Route } from '@/navigation/routes';
import { useAuthServices } from './core/authServices';
import { SignInScreen } from './sign-in/SignInScreen';
import { SignUpScreen } from './sign-up/SignUpScreen';
import { CheckInboxScreen } from './check-inbox/CheckInboxScreen';
import { ConfirmScreen } from './confirm/ConfirmScreen';
import { ForgotPasswordScreen } from './forgot-password/ForgotPasswordScreen';
import { ResetPasswordScreen } from './reset-password/ResetPasswordScreen';

/**
 * Product links draw sign-in in place until the verified session is available.
 * If the visitor used an auth subroute (registration/recovery), resume the router's
 * ephemeral target by replacing that auth entry. Account/session keys retire all
 * resource providers; a team preference never decides whether a link may open.
 */
export function AuthBoundary({
  children,
  unavailable,
  allowReauthentication = false,
}: {
  readonly children: ReactNode;
  readonly unavailable?: (error: string, fallback: ReactNode) => ReactNode;
  readonly allowReauthentication?: boolean;
}) {
  const { session } = useAuthServices();
  const { route, resumeAfterSignIn } = useNavigation();
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );

  useMountEffect(() => {
    void session.bootstrap();
  });

  const [suspended, setSuspended] = useState(false);
  const [returnFailed, setReturnFailed] = useState(false);
  const lifetime = useRef({ alive: false, departed: false, epoch: 0 });
  const retryReturn = useRef<(() => void) | null>(null);
  useMountEffect(() => {
    const owner = lifetime.current;
    owner.alive = true;
    const isCurrent = (epoch: number) => owner.alive && owner.epoch === epoch;
    const resume = async () => {
      const epoch = ++owner.epoch;
      setReturnFailed(false);
      try {
        if (session.getSnapshot().status !== 'authenticated') {
          // Opening work may have begun before departure (including establish).
          // Drain it, then verify again; its response is never return proof.
          await session.bootstrap();
          if (!isCurrent(epoch)) return;
        }
        if (session.getSnapshot().status === 'authenticated') {
          // This drains any refresh begun before departure. Its result alone is
          // never return proof: refresh() below starts only after this drain.
          await session.getRequestAuthorization();
          if (!isCurrent(epoch)) return;
          if (session.getSnapshot().status === 'authenticated')
            await session.refresh();
          else await session.bootstrap();
        } else await session.bootstrap();
        if (!isCurrent(epoch)) return;
        owner.departed = false;
        setSuspended(false);
      } catch {
        if (isCurrent(epoch)) setReturnFailed(true);
      }
    };
    const hide = () => {
      owner.departed = true;
      owner.epoch++;
      // Passive acquisition cleanup must run before BFCache freezes the document,
      // so its catalog streams, sockets and provider owners retire synchronously.
      flushSync(() => {
        setReturnFailed(false);
        setSuspended(true);
      });
    };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted && owner.departed) void resume();
    };
    const catchUp = () => {
      // The deadline timer runs in the background. These are only recovery
      // hints after suspension/network loss; BFCache keeps its fresh-proof flow.
      if (!owner.alive || owner.departed) return;
      const current = session.getSnapshot();
      if (current.status === 'authenticated') {
        // Online/visible are recovery hints, not authority. One explicit retry may
        // bypass the ordinary I/O backoff; its outcome still belongs to the owner.
        const check =
          Date.now() >= current.refreshAfter
            ? session.refresh()
            : session.getRequestAuthorization();
        void check.catch(() => undefined);
      }
    };
    const visibilityChanged = () => {
      if (document.visibilityState === 'visible') catchUp();
    };
    retryReturn.current = () => void resume();
    window.addEventListener('online', catchUp);
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      owner.alive = false;
      owner.epoch++;
      retryReturn.current = null;
      window.removeEventListener('online', catchUp);
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  });
  if (returnFailed)
    return (
      <main className='auth-screen min-h-dvh bg-app-shell flex flex-col items-center justify-center gap-4 px-6'>
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{
            label: 'Try again',
            onClick: () => retryReturn.current?.(),
          }}
        >
          Crystal could not restore your session.
        </InlineNotice>
      </main>
    );
  if (suspended)
    return (
      <main className='auth-screen min-h-dvh bg-app-shell flex items-center justify-center'>
        <InlineNotice appearance='plain' severity='info'>
          Restoring your session…
        </InlineNotice>
      </main>
    );

  switch (snapshot.status) {
    case 'authenticated':
      if (isAuthRoute(route))
        return <ResumeSignInTarget resume={resumeAfterSignIn} />;
      // Every account owns its own catalog and document runtime. A direct
      // account switch must release the previous account's providers.
      return (
        <Fragment
          key={`${snapshot.principal.userId}:${snapshot.principal.sessionId}`}
        >
          {children}
        </Fragment>
      );
    case 'unauthenticated':
      return <AuthScreen route={route} />;
    case 'failed': {
      if (allowReauthentication && isAuthRoute(route))
        return <AuthScreen route={route} />;
      const fallback = (
        <main className='auth-screen min-h-dvh bg-app-shell flex flex-col items-center justify-center gap-4 px-6'>
          <InlineNotice
            appearance='surface'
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
      return unavailable ? unavailable(snapshot.error, fallback) : fallback;
    }
    case 'bootstrapping':
      return (
        <main className='auth-screen min-h-dvh bg-app-shell flex items-center justify-center'>
          <InlineNotice appearance='plain' severity='info'>
            Restoring your session…
          </InlineNotice>
        </main>
      );
  }
}

function AuthScreen({ route }: { readonly route: Route }) {
  switch (route.screen) {
    case 'sign-up':
      return <SignUpScreen name={route.name} email={route.email} />;
    case 'check-inbox':
      return <CheckInboxScreen email={route.email} name={route.name} />;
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

function ResumeSignInTarget({ resume }: { resume(): void }) {
  useMountEffect(resume);
  return <LoadingScreen label='Opening your destination…' />;
}
