import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { AccountDeletionRequest } from '@repo/api-contracts';
import { createAccountDeletionApi } from '../api/accountDeletionApi';
import { useAuthServices } from '../core/authServices';

export function useAccountDeletionMutation() {
  const { session } = useAuthServices();
  const api = useMemo(() => createAccountDeletionApi(session), [session]);
  return useMutation({
    mutationFn: (input: AccountDeletionRequest) => api.request(input),
  });
}
