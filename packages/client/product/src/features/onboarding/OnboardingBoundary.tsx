import type { ApiClient } from '@/shared/api/client';
import type { ReactNode } from 'react';
import { OnboardingScreen } from './OnboardingScreen';
import { useAccountOnboarding } from './queries/useAccountOnboarding';

export function OnboardingBoundary({
  userId,
  children,
  api,
  isCurrentAccount,
}: {
  userId: string;
  children: ReactNode;
  api?: Pick<ApiClient, 'onboarding'>;
  isCurrentAccount?: () => boolean;
}) {
  const onboarding = useAccountOnboarding(userId, api, isCurrentAccount);
  if (
    onboarding.fetchStatus !== 'idle' ||
    onboarding.isError ||
    !onboarding.data
  ) {
    return (
      <main className='auth-screen flex min-h-dvh items-center justify-center bg-app-shell px-6 text-app-ink'>
        {onboarding.isError ? (
          <div className='space-y-4 text-center'>
            <p role='alert'>We couldn’t load your account. Please try again.</p>
            <button
              type='button'
              onClick={() => void onboarding.refetch()}
              className='rounded-lg bg-app-ink px-5 py-3 text-app-shell'
            >
              Try again
            </button>
          </div>
        ) : (
          <p role='status'>
            {onboarding.fetchStatus === 'paused'
              ? 'Waiting for a connection…'
              : 'Getting Crystal ready…'}
          </p>
        )}
      </main>
    );
  }
  return onboarding.data.status === 'pending' ? (
    <OnboardingScreen
      initialState={onboarding.data}
      onComplete={onboarding.complete}
      draftStore={onboarding.draftStore}
    />
  ) : (
    children
  );
}
