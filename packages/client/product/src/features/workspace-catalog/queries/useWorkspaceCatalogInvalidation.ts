import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { workspaceCatalogQueryKeys } from './queryKeys';

export function useWorkspaceCatalogInvalidation() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      }),
    [queryClient],
  );
}
