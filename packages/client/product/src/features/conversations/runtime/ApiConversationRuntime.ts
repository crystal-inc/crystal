import type {
  AgentRunEvent,
  CompleteConversationTurnInput,
  ConversationTurnEvent,
  DeleteConversationSessionInput,
  DeleteConversationSessionResult,
  SendConversationMessageInput,
  SendConversationMessageResult,
} from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';
import type { ConversationRuntime } from './ConversationRuntime';

type CompleteTurnClient = (
  input: CompleteConversationTurnInput,
  options?: { signal?: AbortSignal },
) => Promise<AsyncIterable<ConversationTurnEvent>>;

type DeleteSessionClient = (
  input: DeleteConversationSessionInput,
) => Promise<DeleteConversationSessionResult>;

type SendMessageClient = (
  input: SendConversationMessageInput,
) => Promise<SendConversationMessageResult>;

export function createApiConversationRuntime(
  complete: CompleteTurnClient = apiClient.ai.completeConversationTurn,
  deleteSession: DeleteSessionClient = apiClient.ai.deleteConversationSession,
  sendMessage: SendMessageClient = apiClient.ai.sendMessage,
): ConversationRuntime {
  return {
    async completeTurn({
      signal,
      onAgentRunEvent,
      onSpecializedWorkScopeOpened,
      ...input
    }) {
      const stream = await complete(input, signal ? { signal } : undefined);
      for await (const event of stream) {
        switch (event.kind) {
          case 'specialized-work.scope-opened':
            try {
              onSpecializedWorkScopeOpened?.(event);
            } catch {
              // A canvas rendezvous observer cannot own the durable provider turn.
            }
            break;
          case 'completed':
          case 'failed':
          case 'interrupted':
          case 'unavailable':
          case 'continuation-unavailable':
            return event;
          default:
            try {
              onAgentRunEvent?.(event satisfies AgentRunEvent);
            } catch {
              // A live projection observer cannot own the durable provider turn.
            }
        }
      }
      throw new Error('Conversation turn ended without a terminal result');
    },
    sendMessage,
    deleteSession,
  };
}
