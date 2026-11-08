import { useMemo, type ReactNode } from 'react';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createOnboardingAccountApi } from './api/createOnboardingAccountApi';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { OnboardingBoundary } from './OnboardingBoundary';

export function AuthenticatedOnboardingBoundary({
  children,
  cloud,
}: {
  children: ReactNode;
  /**
   * Pro: the product waits for the account's onboarding.
   * Free works offline from its local library, so it never waits: the onboarding appears once
   * the server confirms one is pending.
   */
  cloud: boolean;
}) {
  const session = useSession();
  const auth = useAuthServices();
  const userId =
    session.status === 'authenticated' ? session.principal.userId : null;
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
