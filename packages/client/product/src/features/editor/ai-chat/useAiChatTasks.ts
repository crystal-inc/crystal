import { useCallback, useState } from 'react';
import { generateId } from '@repo/shared';
import type { AgentModelSummary } from '@repo/api-contracts';
import {
  createAiTask,
  selectAiTaskModel,
  type AiChatMessage,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';

interface AiChatTaskCollection {
  readonly tasks: readonly AiTask[];
  readonly initialSelectedTaskId?: string;
  create(): string | null;
  rename(taskId: string, title: string): void;
  duplicate(taskId: string): void;
  selectModel(taskId: string, model: string): void;
  remove(taskId: string): string | null | undefined;
  persistDraftPrompt(taskId: string, content: string): Promise<boolean>;
  submitConversationPrompt(taskId: string, content: string): Promise<boolean>;
  reset(): void;
}

/** Owns the editor chat projection; the layout only chooses which panel is visible. */
export function useAiChatTasks({
  availableModels,
  conversationPersistence,
}: {
  availableModels: readonly AgentModelSummary[];
  conversationPersistence?: EditorConversationPersistence;
}): AiChatTaskCollection {
  const [tasks, setTasks] = useState<readonly AiTask[]>(
    () => conversationPersistence?.initialTasks ?? [],
  );
  const [persistedTaskIds, setPersistedTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(conversationPersistence?.initialTasks.map((task) => task.id)),
  );
  const selectedConversationId =
    conversationPersistence?.selectedConversationId;
  const initialSelectedTaskId =
    selectedConversationId !== undefined &&
    conversationPersistence?.initialTasks.some(
      (task) => task.id === selectedConversationId,
    )
      ? selectedConversationId
      : undefined;

  const create = useCallback(() => {
    const task = createAiTask({
      id: `task-${generateId()}`,
      availableModels,
    });
    if (task === null) return null;
    setTasks((current) => [task, ...current]);
    return task.id;
  }, [availableModels]);

  const rename = useCallback(
    (taskId: string, title: string) => {
      const nextTitle = title.trim();
      if (!nextTitle) return;
      const persistRename = async () => {
        if (conversationPersistence && persistedTaskIds.has(taskId)) {
          await conversationPersistence.rename(taskId, nextTitle);
        }
        setTasks((current) =>
          current.map((task) =>
            task.id === taskId ? { ...task, title: nextTitle } : task,
          ),
        );
      };
      void persistRename();
    },
    [conversationPersistence, persistedTaskIds],
  );

  const duplicate = useCallback(
    (taskId: string) => {
      const index = tasks.findIndex((task) => task.id === taskId);
      const source = tasks[index];
      if (index === -1 || !source) return;
      const copy: AiTask = {
        id: `task-${generateId()}`,
        title: source.title,
        selectedModel: source.selectedModel,
        messages: source.messages.map((message) => ({
          ...message,
          id: `message-${generateId()}`,
        })),
      };
      setTasks([...tasks.slice(0, index + 1), copy, ...tasks.slice(index + 1)]);
    },
    [tasks],
  );

  const selectModel = useCallback(
    (taskId: string, model: string) => {
      setTasks((current) =>
        current.map((task) =>
          task.id === taskId
            ? selectAiTaskModel(task, model, availableModels)
            : task,
        ),
      );
    },
    [availableModels],
  );

  const remove = useCallback(
    (taskId: string) => {
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index === -1) return undefined;
      const remaining = tasks.filter((task) => task.id !== taskId);
      setTasks(remaining);
      return remaining[Math.min(index, remaining.length - 1)]?.id ?? null;
    },
    [tasks],
  );

  const appendMessage = useCallback(
    (taskId: string, message: AiChatMessage) => {
      setTasks((current) =>
        current.map((task) =>
          task.id === taskId
            ? { ...task, messages: [...task.messages, message] }
            : task,
        ),
      );
    },
    [],
  );

  const persistDraftPrompt = useCallback(
    async (taskId: string, content: string) => {
      const nextContent = content.trim();
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!nextContent || !task) return false;

      if (conversationPersistence && !persistedTaskIds.has(taskId)) {
        const acceptedTask = await conversationPersistence.acceptFirstPrompt(
          task,
          nextContent,
        );
        setTasks((current) =>
          current.map((candidate) =>
            candidate.id === taskId ? acceptedTask : candidate,
          ),
        );
        setPersistedTaskIds((current) => new Set(current).add(taskId));
        return true;
      }

      if (conversationPersistence) return false;
      appendMessage(taskId, {
        id: `message-${generateId()}`,
        role: 'user',
        content: nextContent,
      });
      return true;
    },
    [tasks, appendMessage, conversationPersistence, persistedTaskIds],
  );

  const submitConversationPrompt = useCallback(
    async (taskId: string, content: string) => {
      const nextContent = content.trim();
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!nextContent || !task || !conversationPersistence) return false;
      const completedTask = await conversationPersistence.completePrompt(
        task,
        nextContent,
        (acceptedTask) => {
          setTasks((current) =>
            current.map((candidate) =>
              candidate.id === taskId ? acceptedTask : candidate,
            ),
          );
          setPersistedTaskIds((current) => new Set(current).add(taskId));
        },
      );
      setTasks((current) =>
        current.map((candidate) =>
          candidate.id === taskId ? completedTask : candidate,
        ),
      );
      setPersistedTaskIds((current) => new Set(current).add(taskId));
      return true;
    },
    [conversationPersistence, tasks],
  );

  const reset = useCallback(() => {
    setTasks([]);
    setPersistedTaskIds(new Set());
  }, []);

  return {
    tasks,
    initialSelectedTaskId,
    create,
    rename,
    duplicate,
    selectModel,
    remove,
    persistDraftPrompt,
    submitConversationPrompt,
    reset,
  };
}
