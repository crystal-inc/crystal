import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TourProgressSchema, type MarkTourSeen } from '@repo/api-contracts';
import { useTourAccountApi } from '../api/createTourAccountApi';
import { tourProgressQueryKey } from '../queries/useTourProgress';

export function useMarkTourSeenMutation(userId: string) {
  const api = useTourAccountApi(userId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MarkTourSeen) =>
      TourProgressSchema.parse(await api.markSeen(input)),
    // The server only ever raises a track, so its answer is never older than the cache.
    onSuccess: (progress) =>
      queryClient.setQueryData(tourProgressQueryKey(userId), progress),
  });
}
