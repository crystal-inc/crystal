import { useQueryClient } from '@tanstack/react-query';
import { refreshQueriesAfterWrite } from '@/shared/api/invalidateQueries';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** Preparation and sign-in can change both the device catalog and its models. */
export function useRefreshAgentAvailability() {
  const service = useOptionalAgentSessionService();
  const client = useQueryClient(service?.queries.client);
  return async (waitFor: 'all' | 'catalog' = 'all') => {
    const models = service?.queries.invalidateModels();
    const catalog = refreshQueriesAfterWrite(client, {
      queryKey: agentQueryKeys.catalog(),
      exact: true,
    });
    // ACP settings rows read the catalog. Model discovery can finish in the background.
    if (waitFor === 'catalog') await catalog;
    else await Promise.all([models, catalog]);
  };
}
