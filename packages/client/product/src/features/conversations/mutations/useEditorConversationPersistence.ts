import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { useConversationService } from '../context/ConversationContext';
import { conversationQueryKeys } from '../queries/queryKeys';
import { conversationToAiTask } from '../ui/conversationToAiTask';

/** Conversation writes and initial projection owned by the editor chat shell. */
export interface EditorConversationPersistence {
  initialTasks: readonly AiTask[];
  selectedConversationId?: string;
  acceptFirstPrompt(task: AiTask, text: string): Promise<AiTask>;
  completePrompt?(task: AiTask, text: string): Promise<AiTask>;
  rename(conversationId: string, title: string): Promise<void>;
}

export function useEditorConversationPersistence({
  workspaceId,
  initialTasks,
  selectedConversationId,
}: {
  workspaceId: string;
  initialTasks: readonly AiTask[];
  selectedConversationId?: string;
}): EditorConversationPersistence {
  const { application } = useConversationService();
  const queryClient = useQueryClient();
  const invalidateHistory = useCallback(
    () =>
      queryClient.invalidateQueries({ queryKey: conversationQueryKeys.all }),
    [queryClient],
  );
  const acceptFirstPrompt = useCallback(
    async (task: AiTask, text: string) => {
      const accepted = await application.acceptFirstPrompt({
        conversationId: task.id,
        workspaceId,
        selectedModel: task.selectedModel,
        text,
      });
      await invalidateHistory();
      return conversationToAiTask(accepted);
    },
    [application, invalidateHistory, workspaceId],
  );
  const completePrompt = useCallback(
    async (task: AiTask, text: string) => {
      const completed = await application.submitPrompt({
        conversationId: task.id,
        workspaceId,
        selectedModel: task.selectedModel,
        text,
      });
      await invalidateHistory();
      return conversationToAiTask(completed);
    },
    [application, invalidateHistory, workspaceId],
  );
  const rename = useCallback(
    async (conversationId: string, title: string) => {
      await application.rename(conversationId, title);
      await invalidateHistory();
    },
    [application, invalidateHistory],
  );

  return useMemo(
    () => ({
      initialTasks,
      selectedConversationId,
      acceptFirstPrompt,
      completePrompt,
      rename,
    }),
    [
      initialTasks,
      selectedConversationId,
      acceptFirstPrompt,
      completePrompt,
      rename,
    ],
  );
}
