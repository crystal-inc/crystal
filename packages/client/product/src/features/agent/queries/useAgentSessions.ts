import { useCallback, useSyncExternalStore } from 'react';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** Chat and canvas lease one document poller; QueryClient owns the canonical list. */
export function useAgentSessions(documentId: string) {
  const service = useOptionalAgentSessionService();
  const subscribe = useCallback(
    (notify: () => void) =>
      service
        ? service.queries.observeSessions(documentId, () => notify())
        : () => {},
    [service, documentId],
  );
  const revision = () =>
    service?.queries.sessionsRevision(documentId) ?? 'unavailable';
  // The subscription also owns this reader's share of background discovery.
  useSyncExternalStore(subscribe, revision, revision);
  return useQuery(
    {
      ...(service?.queries.sessionsOptions(documentId) ?? {
        queryKey: [...agentQueryKeys.sessions(documentId), 'unavailable'],
        queryFn: async () => {
          throw new ProductCapabilityUnavailableError();
        },
      }),
      enabled: service !== null,
      refetchOnWindowFocus: false,
    },
    service?.queries.client,
  );
}
