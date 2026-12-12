import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { orpc } from '@/shared/api/orpc';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useAvatarUploadSession } from '@/shared/images/useAvatarUploadSession';

/** Changes the signed-in user's own photo. */
export function useAvatarUpload() {
  const { session } = useAuthServices();
  const queryClient = useQueryClient();
  return useAvatarUploadSession({
    owner: () => {
      const snapshot = session.getSnapshot();
      return snapshot.status === 'authenticated'
        ? snapshot.principal.userId
        : null;
    },
    subscribeOwner: (listener) => session.subscribe(listener),
    api: apiClient.profile.avatar,
    apiBaseUrl: env.VITE_API_URL,
    getAuthorization: () => session.getRequestAuthorization(),
    refresh: () =>
      queryClient.invalidateQueries({ queryKey: orpc.profile.get.queryKey() }),
    errorCodes: {
      busy: 'AVATAR_BUSY',
      conflict: 'AVATAR_CONFLICT',
      incomplete: 'AVATAR_UPLOAD_INCOMPLETE',
      notFound: 'AVATAR_NOT_FOUND',
    },
    copy: {
      ended: 'This photo operation has ended. Choose another photo.',
      pickerFailure: 'Could not open this photo. Please try again.',
    },
  });
}
