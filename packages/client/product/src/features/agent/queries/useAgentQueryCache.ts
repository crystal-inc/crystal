import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { agentQueryKeys } from './queryKeys';

const openedSessionModelKey = (documentId: string, sessionId: string) =>
  ['agent', 'opened-session-model', documentId, sessionId] as const;

/** Cache operations shared by the editor shell and agent chat. */
export function useAgentQueryCache() {
  const queryClient = useQueryClient();
  const service = useOptionalAgentSessionService();
  return useMemo(
    () => ({
      openedSessionModel(
        documentId: string,
        sessionId: string,
      ): string | undefined {
        return queryClient.getQueryData<string>(
          openedSessionModelKey(documentId, sessionId),
        );
      },
      rememberOpenedSessionModel(
        documentId: string,
        sessionId: string,
        modelId: string,
      ): void {
        queryClient.setQueryData(
          openedSessionModelKey(documentId, sessionId),
          modelId,
        );
      },
      refreshSessions(documentId: string): Promise<void> {
        return service
          ? service.queries.invalidateSessions(documentId)
          : queryClient.invalidateQueries({
              queryKey: agentQueryKeys.sessions(documentId),
            });
      },
      removeUndoableTurn(sessionId: string, turnId: string): void {
        queryClient.setQueriesData<readonly string[]>(
          { queryKey: agentQueryKeys.undoableTurns(sessionId) },
          (current) => current?.filter((id) => id !== turnId),
        );
      },
      refreshUndoableTurns(sessionId: string): Promise<void> {
        return queryClient.invalidateQueries({
          queryKey: agentQueryKeys.undoableTurns(sessionId),
        });
      },
    }),
    [queryClient, service],
  );
}
