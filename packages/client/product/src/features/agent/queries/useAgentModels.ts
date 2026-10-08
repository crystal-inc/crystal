import { useQuery } from '@tanstack/react-query';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** The models a new session may pin: Crystal (Vertex) and this device's CLIs. Identity changes clear the query client. */
export function useAgentModels() {
  const service = useAgentSessionService();
  return useQuery({
    queryKey: agentQueryKeys.models(),
    queryFn: () => service.listModels(),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
