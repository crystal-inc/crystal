import { useQuery } from '@tanstack/react-query';
import { AVATAR_IMAGE_POLICY } from '@repo/api-contracts';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';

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
    queryFn: async ({ signal }) => {
      const guard = () => {
        signal.throwIfAborted();
        const current = session.getSnapshot();
        if (
          current.status !== 'authenticated' ||
          current.principal.userId !== owner
        )
          throw new DOMException('Account changed', 'AbortError');
      };
      const authorizedFetch = createAuthorizedFetch(session, {
        beforeSend: guard,
      });
      const response = await authorizedFetch(
        `${env.VITE_API_URL}/rpc/profile/avatar/image/${encodeURIComponent(assetId)}`,
        { signal },
      );
      guard();
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';')[0] !== 'image/webp'
      )
        throw new Error('Could not load profile picture');
      const blob = await response.blob();
      guard();
      if (blob.size === 0 || blob.size > AVATAR_IMAGE_POLICY.maxOutputBytes)
        throw new Error('Invalid profile picture');
      return blob;
    },
  });
}
