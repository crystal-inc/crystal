import { useQuery } from '@tanstack/react-query';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { agentQueryKeys } from './queryKeys';

const ACTIVE = new Set(['queued', 'running']);

/** This document's sessions; polled faster while one of them is working, for the sidebar's dot. */
export function useAgentSessions(documentId: string) {
  const service = useAgentSessionService();
  const documentSync = useDocumentSync();
  return useQuery({
    queryKey: agentQueryKeys.sessions(documentId),
    queryFn: async () => {
      await documentSync?.waitForReady(documentId);
      return service.listSessions(documentId);
    },
    refetchInterval: (query) =>
      query.state.data?.some((session) => session.lastTurn !== null && ACTIVE.has(session.lastTurn.status)) ? 3_000 : 30_000,
  });
}
