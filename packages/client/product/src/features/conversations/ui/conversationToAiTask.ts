import type {
  AiChatMessage,
  AiConversationNotice,
  AiTask,
} from '@/features/ai-agent/domain/aiTask';
import { conversationTurnMessage } from '@/features/ai-agent/domain/aiNotices';
import {
  canSubmitConversationTurn,
  type Conversation,
} from '../domain/conversation';

function assistantPartMessageId(entryId: string, partIndex: number): string {
  return partIndex === 0 ? entryId : `${entryId}:part:${partIndex}`;
}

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
          createdAt: entry.createdAt,
        });
      } else {
        entry.parts.forEach((part, partIndex) => {
          messages.push({
            id: assistantPartMessageId(entry.id, partIndex),
            turnId: turn.id,
            role: 'assistant',
            turnCompleted: turn.status === 'completed',
            content: part.text,
            phase: part.phase,
            createdAt: entry.createdAt,
          });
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
        afterMessageId:
          lastEntry.kind === 'assistant-message'
            ? assistantPartMessageId(
                lastEntry.id,
                Math.max(0, lastEntry.parts.length - 1),
              )
            : lastEntry.id,
        kind: turn.status,
        message: conversationTurnMessage(
          turn.status,
          turn.error ??
            (turn.status === 'pending'
              ? 'Crystal could not confirm how this turn ended'
              : undefined),
        ),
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
