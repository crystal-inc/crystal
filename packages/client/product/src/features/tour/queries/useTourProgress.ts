import { useQuery } from '@tanstack/react-query';
import { TourProgressSchema } from '@repo/api-contracts';
import { useTourAccountApi } from '../api/createTourAccountApi';

export const tourProgressQueryKey = (userId: string) =>
  ['account-tour', userId] as const;

/** The account's tour progress; without an answer from the server no tour runs. */
export function useTourProgress(userId: string) {
  const api = useTourAccountApi(userId);
  return useQuery({
    queryKey: tourProgressQueryKey(userId),
    queryFn: async () => TourProgressSchema.parse(await api.get()),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
