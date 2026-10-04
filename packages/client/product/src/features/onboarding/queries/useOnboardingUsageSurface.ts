import { useQueryClient } from '@tanstack/react-query';
import type { OnboardingState, UsageSurface } from '@repo/api-contracts';
import { onboardingQueryKey } from './useAccountOnboarding';

/** Reads the current cache without retaining a render's onboarding snapshot. */
export function useOnboardingUsageSurface(userId: string | null) {
  const queryClient = useQueryClient();
  return {
    getSurface: (): UsageSurface => {
      if (!userId) return 'account';
      const state = queryClient.getQueryData<OnboardingState>(
        onboardingQueryKey(userId),
      );
      if (!state) return 'account';
      return state.status === 'pending' ? 'onboarding' : 'product';
    },
    subscribeSurfaceChanges: (listener: () => void) =>
      queryClient.getQueryCache().subscribe(listener),
  };
}
