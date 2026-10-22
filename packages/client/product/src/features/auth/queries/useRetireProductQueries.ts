import { useQueryClient } from '@tanstack/react-query';
/** An account or edition transition retires every query from that service lifetime. */
export function useRetireProductQueries() {
  const client = useQueryClient();
  return () => {
    void client.cancelQueries().catch(() => {});
    client.clear();
  };
}
