import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { AgentRunEvent } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import { useConversationService } from '../context/ConversationContext';
import {
  compareConversationActivity,
  type Conversation,
} from '../domain/conversation';
import { conversationQueryKeys } from '../queries/queryKeys';
import { conversationToAiTask } from '../ui/conversationToAiTask';

/** Conversation writes and initial projection owned by the editor chat shell. */
export interface EditorConversationPersistence {
  initialTasks: readonly AiTask[];
  selectedConversationId?: string;
  acceptFirstPrompt(task: AiTask, text: string): Promise<AiTask>;
  completePrompt(
    task: AiTask,
    text: string,
    onAccepted?: (task: AiTask) => void,
    onAgentRunEvent?: (event: AgentRunEvent) => void,
    onSpecializedWorkScopeOpened?: (event: SpecializedWorkScopeOpenedEvent) => void,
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
  const acceptFirstPrompt = useCallback(
    async (task: AiTask, text: string) => {
      if (canvasTargetId === null) throw new Error('Canvas target unavailable');
      const accepted = await application.acceptFirstPrompt({
        conversationId: task.id,
        workspaceId,
        canvasTargetId,
        selectedModel: task.selectedModel,
        text,
      });
      publishHistory(accepted);
      return conversationToAiTask(accepted, { pendingIsLive: true });
    },
    [application, canvasTargetId, publishHistory, workspaceId],
  );
  const completePrompt = useCallback(
    async (
      task: AiTask,
      text: string,
      onAccepted?: (task: AiTask) => void,
      onAgentRunEvent?: (event: AgentRunEvent) => void,
      onSpecializedWorkScopeOpened?: (event: SpecializedWorkScopeOpenedEvent) => void,
    ) => {
      if (canvasTargetId === null) throw new Error('Canvas target unavailable');
      const completed = await application.submitPrompt(
        {
          conversationId: task.id,
          workspaceId,
          canvasTargetId,
          selectedModel: task.selectedModel,
          text,
        },
        {
          onAccepted: (accepted) => {
            publishHistory(accepted);
            onAccepted?.(
              conversationToAiTask(accepted, { pendingIsLive: true }),
            );
          },
          ...(onAgentRunEvent ? { onAgentRunEvent } : {}),
          ...(onSpecializedWorkScopeOpened ? { onSpecializedWorkScopeOpened } : {}),
        },
      );
      if (await application.read(completed.id)) publishHistory(completed);
      return conversationToAiTask(completed);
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
      initialTasks,
      selectedConversationId,
      acceptFirstPrompt,
      completePrompt,
      rename,
      delete: remove,
    }),
    [
      initialTasks,
      selectedConversationId,
      acceptFirstPrompt,
      completePrompt,
      rename,
      remove,
    ],
  );
}
