import { useQueryClient } from '@tanstack/react-query';

/** Account or edition transitions retire queries from the acquired service lifetime. */
export function useProductQueryLifetime() {
  const queryClient = useQueryClient();
  return {
    queryClient,
    retireQueries: () => {
      void queryClient.cancelQueries().catch(() => {});
      queryClient.clear();
    },
  };
}
