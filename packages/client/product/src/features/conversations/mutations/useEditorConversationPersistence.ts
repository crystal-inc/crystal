import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { AgentRunEvent } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import type { SubmitPromptOptions } from '../application/createConversationApplication';
import { useConversationService } from '../context/ConversationContext';
import {
  compareConversationActivity,
  type Conversation,
} from '../domain/conversation';
import { conversationQueryKeys } from '../queries/queryKeys';
import { conversationToAiTask } from '../ui/conversationToAiTask';

/** Conversation writes and initial projection owned by the editor chat shell. */
export interface EditorConversationPersistence {
  readonly workspaceId?: string;
  initialTasks: readonly AiTask[];
  selectedConversationId?: string;
  sendMessage(
    task: AiTask,
    text: string,
    onAccepted?: (task: AiTask) => void,
    onAgentRunEvent?: (event: AgentRunEvent) => void,
    onSpecializedWorkScopeOpened?: (
      event: SpecializedWorkScopeOpenedEvent,
    ) => void,
    clientMessageId?: string,
    signal?: AbortSignal,
    delivery?: Pick<SubmitPromptOptions, 'onQueued' | 'steerCanvasWork'>,
  ): Promise<AiTask>;
  rename(conversationId: string, title: string): Promise<void>;
  delete(conversationId: string, onDeleted: () => void): Promise<void>;
}

export function useEditorConversationPersistence({
  workspaceId,
  canvasTargetId,
  initialTasks,
  selectedConversationId,
}: {
  workspaceId: string;
  canvasTargetId: string | null;
  initialTasks: readonly AiTask[];
  selectedConversationId?: string;
}): EditorConversationPersistence {
  const { application } = useConversationService();
  const queryClient = useQueryClient();
  const publishHistory = useCallback(
    (conversation: Conversation) => {
      queryClient.setQueryData<Conversation[]>(
        conversationQueryKeys.all,
        (current) =>
          current === undefined
            ? undefined
            : [
                ...current.filter(
                  (candidate) => candidate.id !== conversation.id,
                ),
                conversation,
              ].sort(compareConversationActivity),
      );
    },
    [queryClient],
  );
  const sendMessage = useCallback(
    async (
      task: AiTask,
      text: string,
      onAccepted?: (task: AiTask) => void,
      onAgentRunEvent?: (event: AgentRunEvent) => void,
      onSpecializedWorkScopeOpened?: (
        event: SpecializedWorkScopeOpenedEvent,
      ) => void,
      clientMessageId?: string,
      signal?: AbortSignal,
      delivery?: Pick<SubmitPromptOptions, 'onQueued' | 'steerCanvasWork'>,
    ) => {
      if (canvasTargetId === null) throw new Error('Canvas target unavailable');
      let acceptedNewTurn = false;
      const completed = await application.sendMessage(
        {
          conversationId: task.id,
          workspaceId,
          canvasTargetId,
          selectedModel: task.selectedModel,
          text,
        },
        {
          ...delivery,
          onAccepted: (accepted) => {
            acceptedNewTurn = true;
            publishHistory(accepted);
            onAccepted?.(
              conversationToAiTask(accepted, { pendingIsLive: true }),
            );
          },
          ...(onAgentRunEvent ? { onAgentRunEvent } : {}),
          ...(onSpecializedWorkScopeOpened
            ? { onSpecializedWorkScopeOpened }
            : {}),
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(signal ? { signal } : {}),
        },
      );
      const latest = await application.read(completed.id);
      if (latest) publishHistory(latest);
      return conversationToAiTask(latest ?? completed, {
        pendingIsLive: !acceptedNewTurn,
      });
    },
    [application, canvasTargetId, publishHistory, workspaceId],
  );
  const rename = useCallback(
    async (conversationId: string, title: string) => {
      publishHistory(await application.rename(conversationId, title));
    },
    [application, publishHistory],
  );
  const remove = useCallback(
    async (conversationId: string, onDeleted: () => void) => {
      await application.delete(conversationId, {
        onDeleted: () => {
          queryClient.setQueryData<Conversation[]>(
            conversationQueryKeys.all,
            (current) =>
              current?.filter(
                (conversation) => conversation.id !== conversationId,
              ),
          );
          onDeleted();
        },
      });
    },
    [application, queryClient],
  );

  return useMemo(
    () => ({
      workspaceId,
      initialTasks,
      selectedConversationId,
      sendMessage,
      rename,
      delete: remove,
    }),
    [
      workspaceId,
      initialTasks,
      selectedConversationId,
      sendMessage,
      rename,
      remove,
    ],
  );
}
