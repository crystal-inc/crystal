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

/** What the work-space slot shows when it is open. */
export type WorkSpaceView =
  | { readonly kind: 'sync' }
  | { readonly kind: 'tokens' }
  | { readonly kind: 'chat'; readonly taskId: string };

export interface WorkSpaceValue {
  readonly open: boolean;
  readonly view: WorkSpaceView;
  readonly tasks: ReadonlyArray<AiTask>;
  createTask(): void;
  selectTask(taskId: string): void;
  /**
   * Open the canvas-sync surface in the same slot Tokens uses.
   *
   * The work space is where a workspace-wide surface lives, and pairing this
   * page with a page in another tool is exactly that. It is here rather than in
   * `SIDEBAR_VIEWS` because the shipped layout renders this slot and does not
   * render that registry — see `sidebarViews.tsx`.
   */
  showSync(): void;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showTokens(): void;
  renameTask(taskId: string, title: string): void;
  duplicateTask(taskId: string): void;
  removeTask(taskId: string): void;
  recordPrompt(taskId: string, content: string): void;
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
  const [view, setView] = useState<WorkSpaceView>({ kind: 'tokens' });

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

  /**
   * Open a workspace-wide surface, or close the space if it is already showing
   * it — the toggle a chrome button is.
   *
   * One implementation for every such surface: they differ only in which view
   * they name, and two copies of this would be two places for the toggle rule
   * to drift.
   */
  const showSurface = useCallback(
    (kind: Exclude<WorkSpaceView, { kind: 'chat' }>['kind']) => {
      if (open && view.kind === kind) {
        toggle();
        return;
      }
      setView({ kind });
      ensureOpen();
    },
    [ensureOpen, open, toggle, view.kind],
  );

  const showTokens = useCallback(() => showSurface('tokens'), [showSurface]);
  const showSync = useCallback(() => showSurface('sync'), [showSurface]);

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

  return useMemo(
    () => ({
      open,
      view,
      tasks,
      createTask,
      selectTask,
      showTokens,
      showSync,
      renameTask,
      duplicateTask,
      removeTask,
      recordPrompt,
    }),
    [
      open,
      view,
      tasks,
      createTask,
      selectTask,
      showTokens,
      showSync,
      renameTask,
      duplicateTask,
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
