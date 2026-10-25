import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** The models a new session may pin: Crystal (Vertex) and this device's CLIs. Identity changes clear the query client. */
export function useAgentModels() {
  const service = useOptionalAgentSessionService();
  return useQuery({
    enabled: service !== null,
    queryKey: agentQueryKeys.models(),
    queryFn: () => {
      if (!service) throw new ProductCapabilityUnavailableError();
      return service.listModels();
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
