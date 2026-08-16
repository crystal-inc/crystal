import { createContext, use, useCallback, useMemo, useRef, useState } from 'react';
import { generateId } from '@repo/shared';
import {
  createAcpChatSession,
  type AcpChatSession,
} from '@/features/ai-agent/acpChatSession';

/** The agent every chat task talks to. One provider today; a picker later. */
const CHAT_PROVIDER_ID = 'acp:claude-code';

const UNAVAILABLE_MESSAGE: Record<string, string> = {
  'no-agent-host':
    'AI chat runs an agent CLI on your machine, which the desktop app can do and the browser cannot. Open Glaze in the desktop app to use it.',
  'unknown-provider': 'That chat provider is not available in this build.',
};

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

export type WorkSpaceView =
  | { readonly kind: 'variables' }
  | { readonly kind: 'chat'; readonly taskId: string };

export interface WorkSpaceValue {
  readonly open: boolean;
  readonly view: WorkSpaceView;
  readonly tasks: ReadonlyArray<AiTask>;
  createTask(): void;
  selectTask(taskId: string): void;
  showVariables(): void;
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
  const [view, setView] = useState<WorkSpaceView>({ kind: 'variables' });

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
    setView({ kind: 'variables' });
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
          : { kind: 'variables' },
      );
    },
    [tasks, view],
  );

  // One agent session per task, so switching tasks does not lose the agent's
  // own conversation history.
  const sessions = useRef(new Map<string, AcpChatSession>());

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

  /** Grow the LAST message of a task — the assistant reply as it streams. */
  const appendToLastMessage = useCallback((taskId: string, delta: string) => {
    setTasks((current) =>
      current.map((task) => {
        if (task.id !== taskId) return task;
        const last = task.messages[task.messages.length - 1];
        if (!last || last.role !== 'assistant') return task;
        return {
          ...task,
          messages: [
            ...task.messages.slice(0, -1),
            { ...last, content: last.content + delta },
          ],
        };
      }),
    );
  }, []);

  const sendMessage = useCallback(
    (taskId: string, content: string) => {
      const nextContent = content.trim();
      if (!nextContent || !tasks.some((task) => task.id === taskId)) return;
      appendMessage(taskId, {
        id: `message-${generateId()}`,
        role: 'user',
        content: nextContent,
      });

      // The reply bubble is appended before the agent is reached so the send
      // feels answered immediately; it fills in as the stream arrives, and
      // carries the explanation when there is nothing to reach.
      appendMessage(taskId, {
        id: `message-${generateId()}`,
        role: 'assistant',
        content: '',
      });

      void (async () => {
        try {
          let session = sessions.current.get(taskId);
          if (!session) {
            const created = await createAcpChatSession(CHAT_PROVIDER_ID);
            if (typeof created === 'string') {
              // Not an error the user caused, so it reads as a reply rather
              // than a failure toast.
              appendToLastMessage(
                taskId,
                UNAVAILABLE_MESSAGE[created] ?? 'AI chat is unavailable.',
              );
              return;
            }
            session = created;
            sessions.current.set(taskId, session);
          }
          await session.send(nextContent, (delta) =>
            appendToLastMessage(taskId, delta),
          );
        } catch (error: unknown) {
          appendToLastMessage(
            taskId,
            `\n\n${error instanceof Error ? error.message : String(error)}`,
          );
        }
      })();
    },
    [tasks, appendMessage, appendToLastMessage],
  );

  return useMemo(
    () => ({
      open,
      view,
      tasks,
      createTask,
      selectTask,
      showVariables,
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
