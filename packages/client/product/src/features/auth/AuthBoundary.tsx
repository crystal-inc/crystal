import { useSyncExternalStore, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  browserAuthSession,
  type BrowserAuthSession,
} from './authSession';
import { SignInSurface } from './SignInSurface';

export function AuthBoundary({
  children,
  session = browserAuthSession,
  signInHref,
}: {
  readonly children: ReactNode;
  readonly session?: BrowserAuthSession;
  readonly signInHref?: string;
}) {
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
      return children;
    case 'unauthenticated':
      return <SignInSurface signInHref={signInHref} />;
    case 'failed':
      return (
        <main className='min-h-screen bg-bg flex flex-col items-center justify-center gap-4 px-6'>
          <p className='text-title text-foreground' role='alert'>
            Crystal could not restore your session.
          </p>
          <button
            type='button'
            className='min-h-10 rounded-lg bg-primary px-4 text-title font-medium text-primary-foreground'
            onClick={() => void session.bootstrap()}
          >
            Try again
          </button>
        </main>
      );
    case 'bootstrapping':
      return (
        <main className='min-h-screen bg-bg flex items-center justify-center'>
          <p className='text-title text-foreground-muted' role='status'>
            Restoring your session…
          </p>
        </main>
      );
  }
}
