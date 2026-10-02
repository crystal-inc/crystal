import { useMemo, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { OnboardingState, UsageSurface } from '@repo/api-contracts';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createAccountApiClient } from '@/shared/api/client';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { AccountUsageReporter } from '@/features/app-usage/AccountUsageReporter';
import { OnboardingBoundary } from './OnboardingBoundary';
import { onboardingQueryKey } from './queries/useAccountOnboarding';

export function AuthenticatedOnboardingBoundary({
  children,
}: {
  children: ReactNode;
}) {
  const session = useSession();
  const auth = useAuthServices();
  const queryClient = useQueryClient();
  const userId =
    session.status === 'authenticated' ? session.principal.userId : null;
  const api = useMemo(
    () =>
      userId ? createAccountApiClient({ session: auth.session, userId }) : null,
    [auth.session, userId],
  );
  if (!userId || !api) return null;
  const isCurrentAccount = () => {
    const current = auth.session.getSnapshot();
    return (
      current.status === 'authenticated' && current.principal.userId === userId
    );
  };
  const getSurface = (): UsageSurface => {
    const state = queryClient.getQueryData<OnboardingState>(
      onboardingQueryKey(userId),
    );
    if (!state) return 'account';
    return state.status === 'pending' ? 'onboarding' : 'product';
  };
  return (
    <>
      <AccountUsageReporter
        key={`usage:${userId}`}
        getSurface={getSurface}
        isCurrentAccount={isCurrentAccount}
        record={api.appUsage.record}
        subscribeSurfaceChanges={(listener) =>
          queryClient.getQueryCache().subscribe(listener)
        }
      />
      <OnboardingBoundary
        key={`onboarding:${userId}`}
        userId={userId}
        api={api}
        isCurrentAccount={isCurrentAccount}
      >
        {children}
      </OnboardingBoundary>
    </>
  );
}
