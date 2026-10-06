import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createAccountDeletionApi } from '../api/accountDeletionApi';
import { useAuthServices } from '../core/authServices';
import { useSession } from '../core/hooks/useSession';

export function useAccountDeletionReview() {
  const { session } = useAuthServices();
  const identity = useSession();
  const api = useMemo(() => createAccountDeletionApi(session), [session]);
  return useQuery({
    queryKey: [
      'account-deletion-review',
      identity.status === 'authenticated' ? identity.principal.userId : null,
    ],
    queryFn: ({ signal }) => api.review(signal),
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
}
