import { createContext, use, useCallback, useMemo, useState } from 'react';
import { generateId } from '@repo/shared';
import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import {
  createAiTask,
  selectAiTaskModel,
  type AiChatMessage,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';

const EMPTY_AGENT_AVAILABILITY_DIAGNOSTICS: readonly AgentAvailabilityDiagnostic[] =
  Object.freeze([]);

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
  readonly agentAvailabilityDiagnostics: readonly AgentAvailabilityDiagnostic[];
  createTask(): void;
  selectTask(taskId: string): void;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showTokens(): void;
  renameTask(taskId: string, title: string): void;
  duplicateTask(taskId: string): void;
  selectTaskModel(taskId: string, model: string): void;
  removeTask(taskId: string): void;
  recordPrompt(taskId: string, content: string): void;
  reset(): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  readonly availableModels: readonly AgentModelSummary[];
  readonly agentAvailabilityDiagnostics?: readonly AgentAvailabilityDiagnostic[];
  toggle(): void;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
  availableModels,
  agentAvailabilityDiagnostics = EMPTY_AGENT_AVAILABILITY_DIAGNOSTICS,
}: WorkSpacePanelControls): WorkSpaceValue {
  const [tasks, setTasks] = useState<ReadonlyArray<AiTask>>([]);
  const [view, setView] = useState<WorkSpaceView>({ kind: 'tokens' });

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
        fallback
          ? { kind: 'chat', taskId: fallback.id }
          : { kind: 'tokens' },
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
    (taskId: string, content: string) => {
      const nextContent = content.trim();
      if (!nextContent || !tasks.some((task) => task.id === taskId)) return;
      appendMessage(taskId, {
        id: `message-${generateId()}`,
        role: 'user',
        content: nextContent,
      });
    },
    [tasks, appendMessage],
  );

  const reset = useCallback(() => {
    setTasks([]);
    setView({ kind: 'tokens' });
  }, []);

  return useMemo(
    () => ({
      open,
      view,
      tasks,
      canCreateTask: availableModels.length > 0,
      agentAvailabilityDiagnostics,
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
      agentAvailabilityDiagnostics,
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
