import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  OnboardingStateSchema,
  type OnboardingState,
  type CompleteOnboarding,
} from '@repo/api-contracts';
import { ORPCError } from '@orpc/client';
import { apiClient, type ApiClient } from '@/shared/api/client';
import { createOnboardingDraftStore } from '../core/onboardingDraftStore';

export const onboardingQueryKey = (userId: string) =>
  ['account-onboarding', userId] as const;

export function useAccountOnboarding(
  userId: string,
  api: Pick<ApiClient, 'onboarding'> = apiClient,
  isCurrentAccount: () => boolean = () => true,
) {
  const draftStore = useMemo(
    () => createOnboardingDraftStore(userId),
    [userId],
  );
  const assertAccount = () => {
    if (!isCurrentAccount()) throw new ORPCError('UNAUTHORIZED');
  };
  const read = async () => {
    assertAccount();
    const result = await api.onboarding.get();
    assertAccount();
    const state = OnboardingStateSchema.parse(result);
    if (state.status !== 'pending') draftStore.clear();
    return state;
  };
  const client = useQueryClient();
  const queryKey = onboardingQueryKey(userId);
  const query = useQuery({
    queryKey,
    queryFn: read,
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  /** `beforeOpen` runs once the server has it, in the same turn as the product opening. */
  async function complete(
    command: CompleteOnboarding,
    beforeOpen?: () => void,
  ): Promise<OnboardingState> {
    let next: OnboardingState;
    try {
      assertAccount();
      const result = await api.onboarding.complete(command);
      assertAccount();
      next = OnboardingStateSchema.parse(result);
    } catch (writeError) {
      // The final write can commit even if its response is lost. Check authoritative
      // completion before offering a retry; never open product on a local flag alone.
      try {
        const latest = await read();
        if (latest.status !== 'completed') throw writeError;
        next = latest;
      } catch {
        throw writeError;
      }
    }
    assertAccount();
    if (next.status !== 'completed')
      throw new Error('onboarding is not complete');
    draftStore.clear();
    beforeOpen?.();
    client.setQueryData(queryKey, next);
    return next;
  }

  return { ...query, complete, draftStore };
}
