import type {
  AiChatMessage,
  AiConversationNotice,
  AiTask,
} from '@/features/ai-agent/domain/aiTask';
import {
  canSubmitConversationTurn,
  type Conversation,
} from '../domain/conversation';

export function conversationToAiTask(
  conversation: Conversation,
  options: { readonly pendingIsLive?: boolean } = {},
): AiTask {
  const messages: AiChatMessage[] = [];
  const conversationNotices: AiConversationNotice[] = [];
  for (const turn of conversation.turns) {
    for (const entry of turn.entries) {
      if (entry.kind === 'user-message') {
        messages.push({
          id: entry.id,
          turnId: turn.id,
          role: 'user',
          content: entry.text,
        });
      } else {
        messages.push({
          id: entry.id,
          turnId: turn.id,
          role: 'assistant',
          content: entry.parts.map((part) => part.text).join('\n'),
        });
      }
    }
    const lastEntry = turn.entries.at(-1);
    const isUnremarkableLivePendingTurn =
      turn.status === 'pending' &&
      options.pendingIsLive === true &&
      turn.error === undefined;
    const isGenericInterruptedTurn =
      turn.status === 'interrupted' &&
      turn.error === 'The agent turn was interrupted';
    if (
      turn.status !== 'completed' &&
      lastEntry &&
      !isUnremarkableLivePendingTurn &&
      !isGenericInterruptedTurn
    ) {
      conversationNotices.push({
        id: `${turn.id}-status`,
        afterMessageId: lastEntry.id,
        kind: turn.status,
        message:
          turn.error ??
          (turn.status === 'pending'
            ? 'Crystal could not confirm how this turn ended'
            : 'This turn did not complete'),
      });
    }
  }

  return {
    id: conversation.id,
    title: conversation.title,
    selectedModel: conversation.selectedModel,
    messages,
    conversationNotices,
    conversationCanSubmit: canSubmitConversationTurn(conversation),
  };
}
