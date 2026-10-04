import { useMutation } from '@tanstack/react-query';
import { requestAccountRecovery } from '../api/accountDeletionApi';

export function useAccountRecoveryMutation(
  email: string,
  action: 'restore_account' | 'delete_now',
) {
  return useMutation({
    mutationFn: () => requestAccountRecovery(email, action),
  });
}
