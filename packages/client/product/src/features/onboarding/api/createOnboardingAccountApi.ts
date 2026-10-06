import type { AppUsageRecord, CompleteOnboarding } from '@repo/api-contracts';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { createAccountApiClient } from '@/shared/api/client';

/** Concrete callbacks keep the account RPC proxy out of React's prop inspection. */
export function createOnboardingAccountApi(
  session: BrowserAuthSession,
  userId: string,
) {
  const client = createAccountApiClient({ session, userId });
  return {
    onboarding: {
      get: () => client.onboarding.get(),
      complete: (input: CompleteOnboarding) =>
        client.onboarding.complete(input),
    },
    recordUsage: (input: AppUsageRecord) => client.appUsage.record(input),
  };
}
