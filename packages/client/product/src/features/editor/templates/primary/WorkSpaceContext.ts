import { createContext, use, useCallback, useMemo, useState } from 'react';
import { generateId } from '@repo/shared';
import type { AgentModelSummary } from '@repo/api-contracts';
import {
  createAiTask,
  selectAiTaskModel,
  type AiChatMessage,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';

/**
 * What the work space shows. Tokens has no surface dimension here: the aside
 * always holds the single Tokens panel, not a second view mode of this region.
 */
export type WorkSpaceView =
  | { readonly kind: 'tokens' }
  | { readonly kind: 'chat'; readonly taskId: string };

export interface WorkSpaceValue {
  readonly open: boolean;
  readonly view: WorkSpaceView;
  readonly tasks: ReadonlyArray<AiTask>;
  readonly canCreateTask: boolean;
  createTask(): void;
  selectTask(taskId: string): void;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showTokens(): void;
  renameTask(taskId: string, title: string): void;
  duplicateTask(taskId: string): void;
  selectTaskModel(taskId: string, model: string): void;
  removeTask(taskId: string): void;
  recordPrompt(taskId: string, content: string): Promise<boolean> | boolean;
  reset(): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  readonly availableModels: readonly AgentModelSummary[];
  toggle(): void;
  readonly conversationPersistence?: EditorConversationPersistence;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
  availableModels,
  conversationPersistence,
}: WorkSpacePanelControls): WorkSpaceValue {
  const [tasks, setTasks] = useState<ReadonlyArray<AiTask>>(
    () => conversationPersistence?.initialTasks ?? [],
  );
  const [persistedTaskIds, setPersistedTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(conversationPersistence?.initialTasks.map((task) => task.id)),
  );
  const [view, setView] = useState<WorkSpaceView>(() => {
    const selected = conversationPersistence?.selectedConversationId;
    return selected &&
      conversationPersistence?.initialTasks.some((task) => task.id === selected)
      ? { kind: 'chat', taskId: selected }
      : { kind: 'tokens' };
  });

  const ensureOpen = useCallback(() => {
    if (!open) toggle();
  }, [open, toggle]);

  const createTask = useCallback(() => {
    const task = createAiTask({
      id: `task-${generateId()}`,
      availableModels,
    });
    if (task === null) return;
    setTasks((current) => [task, ...current]);
    setView({ kind: 'chat', taskId: task.id });
    ensureOpen();
  }, [availableModels, ensureOpen]);

  const selectTask = useCallback(
    (taskId: string) => {
      if (!tasks.some((task) => task.id === taskId)) return;
      setView({ kind: 'chat', taskId });
      ensureOpen();
    },
    [ensureOpen, tasks],
  );

  const showTokens = useCallback(() => {
    if (open && view.kind === 'tokens') {
      toggle();
      return;
    }
    setView({ kind: 'tokens' });
    ensureOpen();
  }, [ensureOpen, open, toggle, view.kind]);

  const renameTask = useCallback(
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

  const duplicateTask = useCallback(
    (taskId: string) => {
      const index = tasks.findIndex((task) => task.id === taskId);
      const source = tasks[index];
      if (index === -1 || !source) return;
      const copy: AiTask = {
        ...source,
        id: `task-${generateId()}`,
        messages: source.messages.map((message) => ({
          ...message,
          id: `message-${generateId()}`,
        })),
      };
      setTasks([...tasks.slice(0, index + 1), copy, ...tasks.slice(index + 1)]);
    },
    [tasks],
  );

  const selectTaskModel = useCallback(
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

  const removeTask = useCallback(
    (taskId: string) => {
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index === -1) return;
      const remaining = tasks.filter((task) => task.id !== taskId);
      setTasks(remaining);
      if (view.kind !== 'chat' || view.taskId !== taskId) return;
      const fallback = remaining[Math.min(index, remaining.length - 1)];
      setView(
        fallback ? { kind: 'chat', taskId: fallback.id } : { kind: 'tokens' },
      );
    },
    [tasks, view],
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

  const recordPrompt = useCallback(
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

  const reset = useCallback(() => {
    setTasks([]);
    setPersistedTaskIds(new Set());
    setView({ kind: 'tokens' });
  }, []);

  return useMemo(
    () => ({
      open,
      view,
      tasks,
      canCreateTask: availableModels.length > 0,
      createTask,
      selectTask,
      showTokens,
      renameTask,
      duplicateTask,
      selectTaskModel,
      removeTask,
      recordPrompt,
      reset,
    }),
    [
      open,
      view,
      tasks,
      availableModels.length,
      createTask,
      selectTask,
      showTokens,
      renameTask,
      duplicateTask,
      selectTaskModel,
      removeTask,
      recordPrompt,
      reset,
    ],
  );
}

export function useWorkSpace(): WorkSpaceValue {
  const value = use(WorkSpaceContext);
  if (!value) {
    throw new Error('useWorkSpace must be used within the editor layout');
  }
  return value;
}
