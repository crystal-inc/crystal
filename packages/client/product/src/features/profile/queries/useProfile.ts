import { useQuery } from '@tanstack/react-query';
import type { Profile, ProfileUpdate } from '@repo/api-contracts';
import { orpc } from '@/shared/api/orpc';
import { useUpdateProfileMutation } from '../mutations/useUpdateProfileMutation';

export interface UseProfileResult {
  readonly profile: Profile | undefined;
  readonly isLoading: boolean;
  readonly error: unknown;
  readonly save: (update: ProfileUpdate) => Promise<Profile>;
  readonly isSaving: boolean;
  readonly refetch: () => Promise<unknown>;
}

/**
 * The ONE place a component reads or writes the signed-in account's profile.
 *
 * Neither call names an account: the server resolves the subject from the session, so there is
 * no id to pass here — and no way for this client to edit someone else's profile by naming one.
 *
 * The update answers with the profile as the server STORED it (a locale comes back canonical,
 * `pl-pl` as `pl-PL`). Refetch the current profile after a write: another profile operation may
 * have committed since this response was created, so it must not overwrite the query cache.
 */
export function useProfile(): UseProfileResult {
  const query = useProfileData();
  const mutation = useUpdateProfileMutation();

  return {
    profile: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save: mutation.mutateAsync,
    isSaving: mutation.isPending,
    refetch: query.refetch,
  };
}

export function useProfileData(options: { enabled?: boolean } = {}) {
  // Mailbox confirmation happens outside the app; returning must refresh identity.
  return useQuery({
    ...orpc.profile.get.queryOptions(),
    refetchOnWindowFocus: 'always',
    enabled: options.enabled ?? true,
  });
}
