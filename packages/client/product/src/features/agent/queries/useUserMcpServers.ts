import type { UserMcpServerList } from '@repo/api-contracts';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

export function useUserMcpServers(): UseQueryResult<UserMcpServerList> {
  const service = useOptionalAgentSessionService();
  const host = getClientHost().localAi;
  return useQuery(
    {
      queryKey: agentQueryKeys.userMcpServers(),
      queryFn: ({ signal }) =>
        host?.userMcpServers?.(signal) ?? { servers: [] },
      enabled: !!host?.userMcpServers,
      refetchOnWindowFocus: true,
    },
    service?.queries.client,
  );
}
