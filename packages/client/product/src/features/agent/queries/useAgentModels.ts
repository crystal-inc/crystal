import { useCallback, useSyncExternalStore } from 'react';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** The models a new session may pin: Crystal (Vertex) and this device's CLIs. Identity changes clear the query client. */
export function useAgentModels() {
  const service = useOptionalAgentSessionService();
  const subscribe = useCallback(
    (notify: () => void) =>
      service ? service.queries.subscribeOwner(notify) : () => {},
    [service],
  );
  const revision = () => service?.queries.ownerRevision() ?? 0;
  useSyncExternalStore(subscribe, revision, revision);
  return useQuery(
    {
      enabled: service !== null,
      ...(service?.queries.modelsOptions() ?? {
        queryKey: [...agentQueryKeys.models(), 'unavailable'],
        queryFn: async () => {
          throw new ProductCapabilityUnavailableError();
        },
      }),
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
    service?.queries.client,
  );
}
