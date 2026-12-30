import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { agentQueryKeys } from './queryKeys';

/** Chat and canvas lease one library-scoped document poller. */
export function useAgentSessions(documentId: string) {
  const binding = useOptionalWorkspaceDocumentBinding();
  const libraryId =
    binding?.ref.workspaceId === documentId &&
    binding.ref.origin.kind === 'local'
      ? binding.ref.origin.libraryId
      : undefined;
  const service = useOptionalAgentSessionService();
  const subscribe = useCallback(
    (notify: () => void) =>
      service
        ? service.queries.observeSessions(
            documentId,
            () => notify(),
            undefined,
            libraryId,
          )
        : () => {},
    [service, documentId, libraryId],
  );
  const readRevision = () =>
    service?.queries.sessionsRevision(documentId, libraryId) ?? 'unavailable';
  const revision = useSyncExternalStore(subscribe, readRevision, readRevision);
  const options = useMemo(
    () =>
      service?.queries.sessionsOptions(documentId, libraryId) ?? {
        queryKey: [...agentQueryKeys.sessions(documentId), 'unavailable'],
        queryFn: async () => {
          throw new ProductCapabilityUnavailableError();
        },
      },
    // The options carry the owner the service reads for: `revision` says when
    // that changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [service, documentId, libraryId, revision],
  );
  return useQuery(
    {
      ...options,
      enabled: service !== null,
      refetchOnWindowFocus: false,
    },
    service?.queries.client,
  );
}
