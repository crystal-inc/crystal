import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Profile, ProfileUpdate } from '@repo/api-contracts';
import { orpc } from '@/shared/api/orpc';

export interface UseProfileResult {
  readonly profile: Profile | undefined;
  readonly isLoading: boolean;
  readonly error: unknown;
  readonly save: (update: ProfileUpdate) => Promise<Profile>;
  readonly isSaving: boolean;
}

/**
 * The ONE place a component reads or writes the signed-in account's profile.
 *
 * Neither call names an account: the server resolves the subject from the session, so there is
 * no id to pass here — and no way for this client to edit someone else's profile by naming one.
 *
 * The update answers with the profile as the server STORED it (a locale comes back canonical,
 * `pl-pl` as `pl-PL`), and that answer is written straight into the `get` cache, so the screen
 * shows what the server kept rather than what was typed.
 */
export function useProfile(): UseProfileResult {
  const queryClient = useQueryClient();
  const query = useQuery(orpc.profile.get.queryOptions());
  const mutation = useMutation({
    ...orpc.profile.update.mutationOptions(),
    onSuccess: (profile) => {
      queryClient.setQueryData(orpc.profile.get.queryKey(), profile);
    },
  });

  return {
    profile: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save: mutation.mutateAsync,
    isSaving: mutation.isPending,
  };
}
