import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useNavigation } from '@/navigation/RouterProvider';
import { isAuthRoute } from '@/navigation/routes';
import { useAuthServices } from '../core/authServices';
import { useAuthActions } from '../mutations/useAuthActions';
import { openBrowserProviderSignIn } from '../core/browserProviderSignIn';
import { mapAuthError } from '../core/authErrors';
import { env } from '@/env';
import type { BrowserAuthProvider } from '../authSession';
import type { AuthErrorView } from '../core/authErrors';
import type { AuthActionResult } from '../mutations/useAuthActions';
import {
  AUTH_SECONDARY_BUTTON_CLASS,
  AuthAlert,
} from '../components/AuthScreenFrame';
import { hasProviderLogo, ProviderLogo } from '../components/ProviderLogo';

/**
 * One entry per provider the server publishes. Where the host runs the provider in the system
 * browser (`signInWithProvider`), each is a button that waits for the app to be handed the result;
 * a browser with a resource target keeps that intent in the opener while a popup
 * completes sign-in. Only ordinary sign-in without a target uses a full-page link.
 */
export function ProviderSignIn({
  providers,
  signInWithProvider,
}: {
  readonly providers: readonly BrowserAuthProvider[];
  readonly signInWithProvider:
    | ((startUrl: string) => Promise<AuthActionResult>)
    | null;
}) {
  const [error, setError] = useState<AuthErrorView | null>(null);
  // A newer attempt supersedes an older one, whose late answer must not overwrite the screen.
  const latestAttempt = useRef(0);
  const browserAttempt = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const { route, pendingTarget } = useNavigation();
  const { completeBrowserProviderSignIn } = useAuthActions();
  const { session } = useAuthServices();
  const target = pendingTarget ?? route;
  const preserveTarget = target.screen !== 'dashboard' && !isAuthRoute(target);
  useMountEffect(() => () => {
    latestAttempt.current += 1;
    browserAttempt.current?.abort();
  });

  if (providers.length === 0) return null;

  const start = async (startUrl: string) => {
    browserAttempt.current?.abort();
    const attempt = ++latestAttempt.current;
    setError(null);
    if (signInWithProvider === null) {
      const controller = new AbortController();
      browserAttempt.current = controller;
      setPending(true);
      const returned = await openBrowserProviderSignIn({
        startUrl: new URL(startUrl, env.VITE_API_URL).href,
        returnOrigin: window.location.origin,
        signal: controller.signal,
        verifySession: (signal) => session.hasVerifiedCookieSession(signal),
      });
      if (attempt !== latestAttempt.current || controller.signal.aborted)
        return;
      if (returned !== 'returned') {
        setPending(false);
        setError(mapAuthError('AUTH_PROVIDER_SIGN_IN_ABANDONED'));
        return;
      }
      const result = await completeBrowserProviderSignIn(controller.signal);
      if (attempt === latestAttempt.current) {
        setPending(false);
        setError(result.ok ? null : result.error);
      }
      return;
    }
    const result = await signInWithProvider(startUrl);
    if (attempt === latestAttempt.current)
      setError(result.ok ? null : result.error);
  };

  const browserStartUrl = (startUrl: string) => {
    const destination = new URL(startUrl, env.VITE_API_URL);
    destination.searchParams.set('returnTo', window.location.origin);
    return destination.toString();
  };

  // The design's provider row: one equal-width icon button per provider. The visible content is
  // the mark alone, so each still says what it does to assistive technology.
  const content = (provider: BrowserAuthProvider) =>
    hasProviderLogo(provider.provider) ? (
      <ProviderLogo provider={provider.provider} />
    ) : (
      provider.displayName
    );

  return (
    <div className='flex w-full flex-col gap-3'>
      <div className='flex w-full gap-3'>
        {providers.map((provider) =>
          signInWithProvider === null && !preserveTarget ? (
            <a
              key={provider.provider}
              href={browserStartUrl(provider.startUrl)}
              aria-label={`Continue with ${provider.displayName}`}
              className={AUTH_SECONDARY_BUTTON_CLASS}
            >
              {content(provider)}
            </a>
          ) : (
            <button
              key={provider.provider}
              type='button'
              aria-label={`Continue with ${provider.displayName}`}
              className={AUTH_SECONDARY_BUTTON_CLASS}
              onClick={() => void start(provider.startUrl)}
            >
              {content(provider)}
            </button>
          ),
        )}
      </div>
      {pending ? (
        <div
          role='status'
          className='text-center text-[12px] leading-4 text-[var(--auth-text-tertiary)]'
        >
          Finish signing in in the browser.{' '}
          <button
            type='button'
            onClick={() => {
              browserAttempt.current?.abort();
              latestAttempt.current += 1;
              setPending(false);
              setError(mapAuthError('AUTH_PROVIDER_SIGN_IN_ABANDONED'));
            }}
          >
            Cancel sign-in
          </button>
        </div>
      ) : null}
      {error ? <AuthAlert>{error.message}</AuthAlert> : null}
    </div>
  );
}
