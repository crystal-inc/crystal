import type {
  CompleteConversationTurnInput,
  CompleteConversationTurnResult,
} from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';
import type { ConversationRuntime } from './ConversationRuntime';

type CompleteTurnClient = (
  input: CompleteConversationTurnInput,
  options?: { signal?: AbortSignal },
) => Promise<CompleteConversationTurnResult>;

export function createApiConversationRuntime(
  complete: CompleteTurnClient = apiClient.ai.completeConversationTurn,
): ConversationRuntime {
  return {
    completeTurn({ signal, ...input }) {
      return complete(input, signal ? { signal } : undefined);
    },
  };
}
