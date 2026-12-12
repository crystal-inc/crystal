import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AgentCatalog } from '@repo/api-contracts';
import { getClientHost } from '@/platform';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

const CHECKING_INTERVAL_MS = 2_000;
const IDLE_INTERVAL_MS = 60_000;

/** The device's agent catalog: installed and sign-in state of every agent it can run. */
export function useAgentCatalog(): UseQueryResult<AgentCatalog> {
  const service = useOptionalAgentSessionService();
  const host = getClientHost().localAi;
  return useQuery(
    {
      queryKey: agentQueryKeys.catalog(),
      queryFn: async ({ signal }) => {
        if (!host?.agentCatalog) throw new ProductCapabilityUnavailableError();
        return host.agentCatalog(signal);
      },
      enabled: service !== null && !!host?.agentCatalog,
      // Every reader runs this interval, yet the catalog is fetched once per interval: each
      // answer restarts all readers' timers together and they share the fetch in flight.
      refetchInterval: (query) =>
        query.state.data?.agents.some((entry) => entry.signIn === 'checking')
          ? CHECKING_INTERVAL_MS
          : IDLE_INTERVAL_MS,
      refetchOnWindowFocus: true,
    },
    service?.queries.client,
  );
}
