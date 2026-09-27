import { useQuery } from '@tanstack/react-query';
import { orpc } from '@/shared/api/orpc';

export function useAvailableAgentModels() {
  return useQuery({
    ...orpc.ai.listModels.queryOptions(),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
