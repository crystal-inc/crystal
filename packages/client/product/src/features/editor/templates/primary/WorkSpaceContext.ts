import { createContext, use, useCallback, useMemo, useState } from 'react';
import type { AgentModelSummary } from '@repo/api-contracts';
import { generateId } from '@repo/shared';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import {
  createAiTask,
  selectAiTaskModel,
  type AiChatMessage,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';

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
  createTaskFromPrompt(content: string): void;
  selectTask(taskId: string): void;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showTokens(): void;
  renameTask(taskId: string, title: string): void;
  duplicateTask(taskId: string): void;
  selectTaskModel(taskId: string, model: string): void;
  removeTask(taskId: string): void;
  recordPrompt(
    taskId: string,
    content: string,
    attachments?: readonly AiAttachmentRef[],
  ): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  readonly availableModels: readonly AgentModelSummary[];
  toggle(): void;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
  availableModels,
}: WorkSpacePanelControls): WorkSpaceValue {
  const [tasks, setTasks] = useState<ReadonlyArray<AiTask>>([]);
  const [view, setView] = useState<WorkSpaceView>({ kind: 'tokens' });

  const ensureOpen = useCallback(() => {
    if (!open) toggle();
  }, [open, toggle]);

  const openNewTask = useCallback(
    (messages: ReadonlyArray<AiChatMessage>) => {
      const task = createAiTask({
        id: `task-${generateId()}`,
        availableModels,
      });
      if (task === null) return;
      const startedTask: AiTask = { ...task, messages };
      setTasks((current) => [startedTask, ...current]);
      setView({ kind: 'chat', taskId: startedTask.id });
      ensureOpen();
    },
    [availableModels, ensureOpen],
  );

  const createTask = useCallback(() => {
    openNewTask([]);
  }, [openNewTask]);

  const createTaskFromPrompt = useCallback(
    (initialPrompt: string) => {
      const content = initialPrompt.trim();
      if (!content) return;
      openNewTask([
        {
          id: `message-${generateId()}`,
          role: 'user',
          content,
          attachments: [],
        },
      ]);
    },
    [openNewTask],
  );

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

  const renameTask = useCallback((taskId: string, title: string) => {
    const nextTitle = title.trim();
    if (!nextTitle) return;
    setTasks((current) =>
      current.map((task) =>
        task.id === taskId ? { ...task, title: nextTitle } : task,
      ),
    );
  }, []);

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
    (
      taskId: string,
      content: string,
      attachments: readonly AiAttachmentRef[] = [],
    ) => {
      const nextContent = content.trim();
      if (!nextContent || !tasks.some((task) => task.id === taskId)) return;
      appendMessage(taskId, {
        id: `message-${generateId()}`,
        role: 'user',
        content: nextContent,
        attachments: attachments.map((item) => ({ ...item })),
      });
    },
    [tasks, appendMessage],
  );

  return useMemo(
    () => ({
      open,
      view,
      tasks,
      canCreateTask: availableModels.length > 0,
      createTask,
      createTaskFromPrompt,
      selectTask,
      showTokens,
      renameTask,
      duplicateTask,
      selectTaskModel,
      removeTask,
      recordPrompt,
    }),
    [
      open,
      view,
      tasks,
      availableModels.length,
      createTask,
      createTaskFromPrompt,
      selectTask,
      showTokens,
      renameTask,
      duplicateTask,
      selectTaskModel,
      removeTask,
      recordPrompt,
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
