import { useCallback, useSyncExternalStore } from 'react';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AgentModelCatalogStatus } from '@/features/ai-agent/domain/aiNotices';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  isDisabledDeviceModel,
  useDeviceAgentPreferences,
} from '@/features/ai-agent/core/stores/deviceAgentPreferences';

/**
 * The catalogue's status from its last SETTLED answer. A query that never succeeded goes back
 * to `pending` (its error cleared) on every refetch (a Reload, window focus, the interval) so
 * reading `isError` alone hides a failure for as long as each retry runs and shows it again
 * after. The status changes only once an attempt has answered.
 */
export function modelCatalogStatus(
  query: Pick<
    UseQueryResult<unknown>,
    'data' | 'isError' | 'isFetching' | 'errorUpdatedAt' | 'dataUpdatedAt'
  >,
): AgentModelCatalogStatus {
  if (query.data !== undefined) return 'ready';
  if (query.isError) return 'error';
  return query.isFetching && query.errorUpdatedAt > query.dataUpdatedAt
    ? 'error'
    : 'loading';
}

/** Local documents and hosted sessions discover their own model catalogues. */
export function useAgentModels({ includeDisabled = false } = {}) {
  const service = useOptionalAgentSessionService();
  const disabledAgents = useDeviceAgentPreferences(
    (state) => state.disabledAgents,
  );
  const binding = useOptionalWorkspaceDocumentBinding();
  const local = binding?.ref.origin.kind === 'local' ? binding.ref : undefined;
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
      ...(service?.queries.modelsOptions(
        local?.workspaceId,
        local?.origin.kind === 'local' ? local.origin.libraryId : undefined,
      ) ?? {
        queryKey: [...agentQueryKeys.models(), 'unavailable'],
        queryFn: async () => {
          throw new ProductCapabilityUnavailableError();
        },
      }),
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
      select: (catalog) =>
        includeDisabled || !disabledAgents.length
          ? catalog
          : {
              ...catalog,
              models: catalog.models.filter(
                (model) => !isDisabledDeviceModel(model, disabledAgents),
              ),
            },
    },
    service?.queries.client,
  );
}
