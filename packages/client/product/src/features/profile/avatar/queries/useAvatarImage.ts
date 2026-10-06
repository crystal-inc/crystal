import { useQuery } from '@tanstack/react-query';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { fetchAvatarImage } from '../api/avatarImageApi';

export function useAvatarImage(assetId: string) {
  const { session } = useAuthServices();
  const state = useSession();
  const owner =
    state.status === 'authenticated' ? state.principal.userId : null;
  return useQuery({
    queryKey: ['profile', owner, 'avatar-image', assetId],
    enabled: owner !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      fetchAvatarImage({ session, owner, assetId, signal }),
  });
}
