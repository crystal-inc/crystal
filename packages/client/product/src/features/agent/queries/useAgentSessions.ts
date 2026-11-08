import { useCallback, useSyncExternalStore } from 'react';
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
  const revision = () =>
    service?.queries.sessionsRevision(documentId, libraryId) ?? 'unavailable';
  useSyncExternalStore(subscribe, revision, revision);
  return useQuery(
    {
      ...(service?.queries.sessionsOptions(documentId, libraryId) ?? {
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
