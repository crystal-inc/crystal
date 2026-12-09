import { useMemo } from 'react';
import type { MarkTourSeen, TourProgress } from '@repo/api-contracts';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createAccountApiClient } from '@/shared/api/client';

export interface TourApi {
  get(): Promise<TourProgress>;
  markSeen(input: MarkTourSeen): Promise<TourProgress>;
}

/** Concrete callbacks keep the account RPC proxy out of React's prop inspection. */
export function createTourAccountApi(
  session: BrowserAuthSession,
  userId: string,
): TourApi {
  const client = createAccountApiClient({ session, userId });
  return {
    get: () => client.tour.get(),
    markSeen: (input) => client.tour.markSeen(input),
  };
}

/** The tour's calls for one account; Free reaches them too, so they go through its own client. */
export function useTourAccountApi(userId: string): TourApi {
  const { session } = useAuthServices();
  return useMemo(
    () => createTourAccountApi(session, userId),
    [session, userId],
  );
}
