import type {
  CompleteConversationTurnInput,
  CompleteConversationTurnResult,
  DeleteConversationSessionInput,
  DeleteConversationSessionResult,
} from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';
import type { ConversationRuntime } from './ConversationRuntime';

type CompleteTurnClient = (
  input: CompleteConversationTurnInput,
  options?: { signal?: AbortSignal },
) => Promise<CompleteConversationTurnResult>;

type DeleteSessionClient = (
  input: DeleteConversationSessionInput,
) => Promise<DeleteConversationSessionResult>;

export function createApiConversationRuntime(
  complete: CompleteTurnClient = apiClient.ai.completeConversationTurn,
  deleteSession: DeleteSessionClient = apiClient.ai.deleteConversationSession,
): ConversationRuntime {
  return {
    completeTurn({ signal, ...input }) {
      return complete(input, signal ? { signal } : undefined);
    },
    deleteSession,
  };
}
