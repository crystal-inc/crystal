import { useMemo, type ReactNode } from 'react';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createOnboardingAccountApi } from './api/createOnboardingAccountApi';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { AccountUsageReporter } from '@/features/app-usage/AccountUsageReporter';
import { OnboardingBoundary } from './OnboardingBoundary';
import { useOnboardingUsageSurface } from './queries/useOnboardingUsageSurface';

export function AuthenticatedOnboardingBoundary({
  children,
  cloud,
}: {
  children: ReactNode;
  /**
   * Pro: the product waits for the account's onboarding and reports usage (a cloud service).
   * Free works offline from its local library, so it never waits: the onboarding appears once
   * the server confirms one is pending, and no usage is reported.
   */
  cloud: boolean;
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
  if (!userId || !api) return cloud ? null : <>{children}</>;
  const isCurrentAccount = () => {
    const current = auth.session.getSnapshot();
    return (
      current.status === 'authenticated' && current.principal.userId === userId
    );
  };
  return (
    <>
      {cloud ? (
        <AccountUsageReporter
          key={`usage:${userId}`}
          getSurface={getSurface}
          isCurrentAccount={isCurrentAccount}
          record={api.recordUsage}
          subscribeSurfaceChanges={subscribeSurfaceChanges}
        />
      ) : null}
      <OnboardingBoundary
        key={`onboarding:${userId}`}
        userId={userId}
        api={api}
        isCurrentAccount={isCurrentAccount}
        blocking={cloud}
      >
        {children}
      </OnboardingBoundary>
    </>
  );
}
