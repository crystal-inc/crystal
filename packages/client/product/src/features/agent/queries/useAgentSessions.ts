import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useAgentDocumentKey } from '../hooks/useAgentDocumentKey';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { agentQueryKeys } from './queryKeys';

const ACTIVE = new Set(['queued', 'running']);

/** This document's sessions; polled faster while one of them is working, for the sidebar's dot. */
export function useAgentSessions(documentId: string) {
  const binding = useOptionalWorkspaceDocumentBinding();
  const libraryId =
    binding?.ref.origin.kind === 'local'
      ? binding.ref.origin.libraryId
      : undefined;
  const documentKey = useAgentDocumentKey(documentId);
  const service = useOptionalAgentSessionService();
  const documentSync = useDocumentSync();
  return useQuery({
    enabled: service !== null,
    queryKey: agentQueryKeys.sessions(documentKey),
    queryFn: async () => {
      if (!service) throw new ProductCapabilityUnavailableError();
      if (!service.listsOnDeviceSessions?.(documentId))
        await documentSync?.waitForReady(documentId);
      return service.listSessions(documentId, libraryId);
    },
    refetchInterval: (query) =>
      query.state.data?.some(
        (session) =>
          session.lastTurn !== null && ACTIVE.has(session.lastTurn.status),
      )
        ? 3_000
        : 30_000,
  });
}
