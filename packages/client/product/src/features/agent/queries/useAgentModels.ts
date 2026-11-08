import { useCallback, useSyncExternalStore } from 'react';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';

/** Local documents and hosted sessions discover their own model catalogues. */
export function useAgentModels() {
  const service = useOptionalAgentSessionService();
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
    },
    service?.queries.client,
  );
}
