import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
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
          <InlineNotice appearance='surface'
            severity='error'
            action={{
              label: 'Try again',
              onClick: () => void onboarding.refetch(),
            }}
          >
            We couldn’t load your account. Please try again.
          </InlineNotice>
        ) : (
          <InlineNotice appearance='plain' severity='info'>
            {onboarding.fetchStatus === 'paused'
              ? 'Waiting for a connection…'
              : 'Getting Crystal ready…'}
          </InlineNotice>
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
