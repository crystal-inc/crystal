import type { AiChatMessage, AiTask } from '@/features/ai-agent/domain/aiTask';
import type { Conversation } from '../domain/conversation';

export function conversationToAiTask(conversation: Conversation): AiTask {
  const messages: AiChatMessage[] = conversation.turns.flatMap((turn) =>
    turn.entries.map((entry) => {
      if (entry.kind === 'user-message') {
        return { id: entry.id, role: 'user' as const, content: entry.text };
      }
      return {
        id: entry.id,
        role: 'assistant' as const,
        content: entry.parts.map((part) => part.text).join('\n'),
      };
    }),
  );
  const latestTurn = conversation.turns.at(-1);
  const conversationState =
    latestTurn && latestTurn.status !== 'completed'
      ? {
          kind: latestTurn.status,
          message:
            latestTurn.error ??
            (latestTurn.status === 'pending'
              ? 'The agent is working on this turn'
              : 'This turn did not complete'),
          canSubmit:
            conversation.lifecycle === 'active' &&
            latestTurn.status !== 'pending' &&
            latestTurn.status !== 'unknown' &&
            conversation.continuationReference !== null,
        }
      : undefined;

  return {
    id: conversation.id,
    title: conversation.title,
    selectedModel: conversation.selectedModel,
    messages,
    ...(conversationState ? { conversationState } : {}),
  };
}
