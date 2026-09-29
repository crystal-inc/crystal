import { useRef, useState } from 'react';
import { env } from '@/env';
import type { BrowserAuthProvider } from '../authSession';
import type { AuthErrorView } from '../core/authErrors';
import type { AuthActionResult } from '../mutations/useAuthActions';
import { AuthAlert } from '../components/AuthScreenFrame';

const PROVIDER_CLASS =
  'inline-flex h-10 items-center justify-center rounded-md border border-border bg-transparent px-3 text-title font-medium text-app-ink transition-colors hover:bg-app-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink';

/**
 * One entry per provider the server publishes. Where the host runs the provider in the system
 * browser (`signInWithProvider`), each is a button that waits for the app to be handed the result;
 * everywhere else it is a plain link to the server's start URL, a full-page redirect the server
 * drives that returns with the session cookie already set.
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

  if (providers.length === 0) return null;

  const start = async (startUrl: string) => {
    if (signInWithProvider === null) return;
    const attempt = ++latestAttempt.current;
    setError(null);
    const result = await signInWithProvider(startUrl);
    if (attempt === latestAttempt.current) setError(result.ok ? null : result.error);
  };

  const browserStartUrl = (startUrl: string) => {
    const destination = new URL(startUrl, env.VITE_API_URL);
    destination.searchParams.set('returnTo', window.location.origin);
    return destination.toString();
  };

  return (
    <div className='flex flex-col gap-2'>
      {providers.map((provider) =>
        signInWithProvider === null ? (
          <a key={provider.provider} href={browserStartUrl(provider.startUrl)} className={PROVIDER_CLASS}>
            Continue with {provider.displayName}
          </a>
        ) : (
          <button
            key={provider.provider}
            type='button'
            className={PROVIDER_CLASS}
            onClick={() => void start(provider.startUrl)}
          >
            Continue with {provider.displayName}
          </button>
        ),
      )}
      {error ? <AuthAlert>{error.message}</AuthAlert> : null}
    </div>
  );
}
