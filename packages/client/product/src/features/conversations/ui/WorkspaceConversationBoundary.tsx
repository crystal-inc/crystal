import { useMemo, type ReactNode } from 'react';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { useConversations } from '../queries/useConversations';
import { conversationToAiTask } from './conversationToAiTask';

export interface WorkspaceConversationSeed {
  readonly workspaceId: string;
  readonly initialTasks: readonly AiTask[];
  readonly selectedConversationId?: string;
}

/** Owns loading and projection of one workspace's durable conversation history. */
export function WorkspaceConversationBoundary({
  workspaceId,
  selectedConversationId,
  children,
}: {
  workspaceId: string;
  selectedConversationId?: string;
  children(seed: WorkspaceConversationSeed): ReactNode;
}) {
  const conversations = useConversations();
  const initialTasks = useMemo(
    () =>
      (conversations.data ?? [])
        .filter((conversation) => conversation.workspaceId === workspaceId)
        .map((conversation) => conversationToAiTask(conversation)),
    [conversations.data, workspaceId],
  );

  if (conversations.isPending) {
    return <p role='status'>Loading conversations…</p>;
  }

  if (conversations.isError) {
    return <p role='alert'>{conversations.error.message}</p>;
  }

  return children({
    workspaceId,
    initialTasks,
    selectedConversationId,
  });
}
