import { useMemo, type ReactNode } from 'react';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createOnboardingAccountApi } from './api/createOnboardingAccountApi';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { AccountUsageReporter } from '@/features/app-usage/AccountUsageReporter';
import { OnboardingBoundary } from './OnboardingBoundary';
import { useOnboardingUsageSurface } from './queries/useOnboardingUsageSurface';

export function AuthenticatedOnboardingBoundary({
  children,
}: {
  children: ReactNode;
}) {
  const session = useSession();
  const auth = useAuthServices();
  const userId =
    session.status === 'authenticated' ? session.principal.userId : null;
  const { getSurface, subscribeSurfaceChanges } =
    useOnboardingUsageSurface(userId);
  const api = useMemo(
    () => (userId ? createOnboardingAccountApi(auth.session, userId) : null),
    [auth.session, userId],
  );
  if (!userId || !api) return null;
  const isCurrentAccount = () => {
    const current = auth.session.getSnapshot();
    return (
      current.status === 'authenticated' && current.principal.userId === userId
    );
  };
  return (
    <>
      <AccountUsageReporter
        key={`usage:${userId}`}
        getSurface={getSurface}
        isCurrentAccount={isCurrentAccount}
        record={api.recordUsage}
        subscribeSurfaceChanges={subscribeSurfaceChanges}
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
