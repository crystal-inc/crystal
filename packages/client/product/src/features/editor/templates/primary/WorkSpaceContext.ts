import { createContext, use, useCallback, useMemo, useState } from 'react';
import { generateId } from '@repo/shared';

export interface AiChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface AiTask {
  readonly id: string;
  readonly title: string;
  readonly messages: ReadonlyArray<AiChatMessage>;
}

/**
 * Which Tokens surface the work space shows. The BASIC panel is the surface —
 * it lives in the left aside and is where a designer arrives. The ADVANCED
 * workbench is that panel EXPANDED, reached from it and from nowhere else.
 */
export type TokensSurface = 'basic' | 'advanced';

export type WorkSpaceView =
  | { readonly kind: 'variables'; readonly surface: TokensSurface }
  | { readonly kind: 'chat'; readonly taskId: string };

export interface WorkSpaceValue {
  readonly open: boolean;
  readonly view: WorkSpaceView;
  readonly tasks: ReadonlyArray<AiTask>;
  createTask(): void;
  selectTask(taskId: string): void;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showVariables(): void;
  /** SHOW the basic Tokens panel, idempotently — a "go here" control's verb. */
  ensureVariables(): void;
  /** SHOW the advanced workbench — the panel's "Open in manager" control. */
  showAdvancedVariables(): void;
  renameTask(taskId: string, title: string): void;
  duplicateTask(taskId: string): void;
  removeTask(taskId: string): void;
  sendMessage(taskId: string, content: string): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  toggle(): void;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
}: WorkSpacePanelControls): WorkSpaceValue {
  const [tasks, setTasks] = useState<ReadonlyArray<AiTask>>([]);
  const [view, setView] = useState<WorkSpaceView>({
    kind: 'variables',
    surface: 'basic',
  });

  const ensureOpen = useCallback(() => {
    if (!open) toggle();
  }, [open, toggle]);

  const createTask = useCallback(() => {
    const task: AiTask = {
      id: `task-${generateId()}`,
      title: 'Untitled task',
      messages: [],
    };
    setTasks((current) => [task, ...current]);
    setView({ kind: 'chat', taskId: task.id });
    ensureOpen();
  }, [ensureOpen]);

  const selectTask = useCallback(
    (taskId: string) => {
      if (!tasks.some((task) => task.id === taskId)) return;
      setView({ kind: 'chat', taskId });
      ensureOpen();
    },
    [ensureOpen, tasks],
  );

  const showVariables = useCallback(() => {
    if (open && view.kind === 'variables') {
      toggle();
      return;
    }
    // Opening the work space lands on the basic panel, never on the expanded
    // workbench: expanding is a move the designer makes from the panel.
    setView({ kind: 'variables', surface: 'basic' });
    ensureOpen();
  }, [ensureOpen, open, toggle, view.kind]);

  const ensureVariables = useCallback(() => {
    setView({ kind: 'variables', surface: 'basic' });
    ensureOpen();
  }, [ensureOpen]);

  const showAdvancedVariables = useCallback(() => {
    setView({ kind: 'variables', surface: 'advanced' });
    ensureOpen();
  }, [ensureOpen]);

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
          : { kind: 'variables', surface: 'basic' },
      );
    },
    [tasks, view],
  );

  const sendMessage = useCallback(
    (taskId: string, content: string) => {
      const nextContent = content.trim();
      if (!nextContent || !tasks.some((task) => task.id === taskId)) return;
      const message: AiChatMessage = {
        id: `message-${generateId()}`,
        role: 'user',
        content: nextContent,
      };
      setTasks((current) =>
        current.map((task) =>
          task.id === taskId
            ? { ...task, messages: [...task.messages, message] }
            : task,
        ),
      );
    },
    [tasks],
  );

  return useMemo(
    () => ({
      open,
      view,
      tasks,
      createTask,
      selectTask,
      showVariables,
      ensureVariables,
      showAdvancedVariables,
      renameTask,
      duplicateTask,
      removeTask,
      sendMessage,
    }),
    [
      open,
      view,
      tasks,
      createTask,
      selectTask,
      showVariables,
      ensureVariables,
      showAdvancedVariables,
      renameTask,
      duplicateTask,
      removeTask,
      sendMessage,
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
