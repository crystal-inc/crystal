import { useMutation, useQueryClient } from '@tanstack/react-query';
import { orpc } from '@/shared/api/orpc';

export function useUpdateProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...orpc.profile.update.mutationOptions(),
    // A concurrent profile operation may already be newer than this response.
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: orpc.profile.get.queryKey() }),
  });
}
