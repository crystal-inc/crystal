import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { workspaceRefKey } from '@repo/workspace';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { agentQueryKeys } from './queryKeys';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';

const openedSessionModelKey = (documentId: string, sessionId: string) =>
  ['agent', 'opened-session-model', documentId, sessionId] as const;

/** Cache operations shared by the editor shell and agent chat. */
export function useAgentQueryCache() {
  const binding = useOptionalWorkspaceDocumentBinding();
  const key = binding ? workspaceRefKey(binding.ref) : undefined;
  const documentId = binding?.ref.workspaceId;
  const queryClient = useQueryClient();
  const service = useOptionalAgentSessionService();
  return useMemo(() => {
    const scoped = (id: string) => (id === documentId && key ? key : id);
    return {
      openedSessionModel(
        documentId: string,
        sessionId: string,
      ): string | undefined {
        return queryClient.getQueryData<string>(
          openedSessionModelKey(scoped(documentId), sessionId),
        );
      },
      rememberOpenedSessionModel(
        documentId: string,
        sessionId: string,
        modelId: string,
      ): void {
        queryClient.setQueryData(
          openedSessionModelKey(scoped(documentId), sessionId),
          modelId,
        );
      },
      refreshSessions(documentId: string): Promise<void> {
        const libraryId =
          binding?.ref.workspaceId === documentId &&
          binding.ref.origin.kind === 'local'
            ? binding.ref.origin.libraryId
            : undefined;
        return service
          ? service.queries.invalidateSessions(documentId, libraryId)
          : invalidateQueriesIncludingInFlight(
              queryClient,
              agentQueryKeys.sessions(scoped(documentId)),
            );
      },
      removeUndoableTurn(sessionId: string, turnId: string): void {
        queryClient.setQueriesData<readonly string[]>(
          { queryKey: agentQueryKeys.undoableTurns(sessionId) },
          (current) => current?.filter((id) => id !== turnId),
        );
      },
      refreshUndoableTurns(sessionId: string): Promise<void> {
        return invalidateQueriesIncludingInFlight(
          queryClient,
          agentQueryKeys.undoableTurns(sessionId),
        );
      },
    };
  }, [queryClient, documentId, key, service, binding]);
}
