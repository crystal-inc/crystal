import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { EmailChangeRequest } from '@repo/api-contracts';
import { createEmailChangeApi } from '../api/emailChangeApi';
import { useAuthServices } from '../core/authServices';

export function useEmailChangeMutation(takeInput: () => EmailChangeRequest) {
  const { session } = useAuthServices();
  const api = useMemo(() => createEmailChangeApi(session), [session]);
  return useMutation({
    gcTime: 0,
    retry: false,
    // Read and clear the form at send time; passwords never enter mutation variables or results.
    mutationFn: async () => {
      await api.request(takeInput());
    },
  });
}
