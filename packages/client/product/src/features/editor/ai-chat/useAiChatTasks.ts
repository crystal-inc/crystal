import {
  useCallback,
  useRef,
  useState,
  type SetStateAction,
} from 'react';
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
  remove(
    taskId: string,
    onRemoved: (fallbackTaskId: string | null) => void,
  ): Promise<boolean>;
  persistDraftPrompt(taskId: string, content: string): Promise<boolean>;
  submitConversationPrompt(taskId: string, content: string): Promise<boolean>;
  reset(): void;
}

interface PendingTaskPersistence {
  readonly local: Promise<void>;
  readonly operation: Promise<boolean>;
}

const EMPTY_PERSISTED_TASKS: readonly AiTask[] = [];

function reconcilePersistedTasks(
  current: readonly AiTask[],
  currentPersistedIds: ReadonlySet<string>,
  observed: readonly AiTask[],
): readonly AiTask[] {
  const observedIds = new Set(observed.map((task) => task.id));
  const local = current.filter(
    (task) => !currentPersistedIds.has(task.id) && !observedIds.has(task.id),
  );
  return [...local, ...observed];
}

/** Owns the editor chat projection; the layout only chooses which panel is visible. */
export function useAiChatTasks({
  availableModels,
  conversationPersistence,
}: {
  availableModels: readonly AgentModelSummary[];
  conversationPersistence?: EditorConversationPersistence;
}): AiChatTaskCollection {
  const observedPersistedTasks =
    conversationPersistence?.initialTasks ?? EMPTY_PERSISTED_TASKS;
  const [tasks, setTasksState] = useState<readonly AiTask[]>(
    () => observedPersistedTasks,
  );
  const tasksRef = useRef(tasks);
  const setTasks = useCallback(
    (action: SetStateAction<readonly AiTask[]>) => {
      setTasksState((current) => {
        const next = typeof action === 'function' ? action(current) : action;
        tasksRef.current = next;
        return next;
      });
    },
    [],
  );
  const [persistedTaskIds, setPersistedTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(observedPersistedTasks.map((task) => task.id)),
  );
  const [lastObservedPersistedTasks, setLastObservedPersistedTasks] = useState(
    observedPersistedTasks,
  );
  const pendingPersistenceByTaskId = useRef(
    new Map<string, PendingTaskPersistence>(),
  );

  if (lastObservedPersistedTasks !== observedPersistedTasks) {
    setLastObservedPersistedTasks(observedPersistedTasks);
    setTasksState((current) =>
      reconcilePersistedTasks(
        current,
        persistedTaskIds,
        observedPersistedTasks,
      ),
    );
    setPersistedTaskIds(
      new Set(observedPersistedTasks.map((task) => task.id)),
    );
  }
  const trackPersistence = useCallback(
    (
      taskId: string,
      local: Promise<void>,
      operation: Promise<boolean>,
    ): Promise<boolean> => {
      const tracked = operation.finally(() => {
        if (
          pendingPersistenceByTaskId.current.get(taskId)?.operation === tracked
        ) {
          pendingPersistenceByTaskId.current.delete(taskId);
        }
      });
      pendingPersistenceByTaskId.current.set(taskId, {
        local,
        operation: tracked,
      });
      return tracked;
    },
    [],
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
  }, [availableModels, setTasks]);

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
    [conversationPersistence, persistedTaskIds, setTasks],
  );

  const duplicate = useCallback(
    (taskId: string) => {
      setTasks((current) => {
        const index = current.findIndex((task) => task.id === taskId);
        const source = current[index];
        if (index === -1 || !source) return current;
        const copy: AiTask = {
          id: `task-${generateId()}`,
          title: source.title,
          selectedModel: source.selectedModel,
          messages: source.messages.map((message) => ({
            ...message,
            id: `message-${generateId()}`,
          })),
        };
        return [
          ...current.slice(0, index + 1),
          copy,
          ...current.slice(index + 1),
        ];
      });
    },
    [setTasks],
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
    [availableModels, setTasks],
  );

  const remove = useCallback(
    async (
      taskId: string,
      onRemoved: (fallbackTaskId: string | null) => void,
    ) => {
      tasksRef.current = tasks;
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index === -1) return false;
      const pendingPersistence = pendingPersistenceByTaskId.current.get(taskId);
      if (pendingPersistence) await pendingPersistence.local;
      const removeProjection = () => {
        const current = tasksRef.current;
        const currentIndex = current.findIndex((task) => task.id === taskId);
        if (currentIndex === -1) return;
        const remaining = current.filter((task) => task.id !== taskId);
        setTasks(remaining);
        setPersistedTaskIds((current) => {
          const next = new Set(current);
          next.delete(taskId);
          return next;
        });
        onRemoved(
          remaining[Math.min(currentIndex, remaining.length - 1)]?.id ?? null,
        );
      };
      if (
        conversationPersistence &&
        (persistedTaskIds.has(taskId) || pendingPersistence !== undefined)
      ) {
        await conversationPersistence.delete(taskId, removeProjection);
        return true;
      }
      removeProjection();
      return true;
    },
    [conversationPersistence, persistedTaskIds, setTasks, tasks],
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
    [setTasks],
  );

  const persistDraftPrompt = useCallback(
    async (taskId: string, content: string) => {
      const nextContent = content.trim();
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!nextContent || !task) return false;

      if (conversationPersistence && !persistedTaskIds.has(taskId)) {
        const operation = (async () => {
          const acceptedTask =
            await conversationPersistence.acceptFirstPrompt(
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
        })();
        return trackPersistence(
          taskId,
          operation.then(() => undefined),
          operation,
        );
      }

      if (conversationPersistence) return false;
      appendMessage(taskId, {
        id: `message-${generateId()}`,
        role: 'user',
        content: nextContent,
      });
      return true;
    },
    [
      tasks,
      appendMessage,
      conversationPersistence,
      persistedTaskIds,
      setTasks,
      trackPersistence,
    ],
  );

  const submitConversationPrompt = useCallback(
    async (taskId: string, content: string) => {
      const nextContent = content.trim();
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!nextContent || !task || !conversationPersistence) return false;
      let resolveLocal!: () => void;
      const local = new Promise<void>((resolve) => {
        resolveLocal = resolve;
      });
      const operation = (async () => {
        try {
          const completedTask = await conversationPersistence.completePrompt(
            task,
            nextContent,
            (acceptedTask) => {
              setTasks((current) =>
                current.map((candidate) =>
                  candidate.id === taskId ? acceptedTask : candidate,
                ),
              );
              setPersistedTaskIds((current) =>
                new Set(current).add(taskId),
              );
              resolveLocal();
            },
          );
          setTasks((current) =>
            current.map((candidate) =>
              candidate.id === taskId ? completedTask : candidate,
            ),
          );
          setPersistedTaskIds((current) =>
            tasksRef.current.some((candidate) => candidate.id === taskId)
              ? new Set(current).add(taskId)
              : current,
          );
          resolveLocal();
          return true;
        } catch (error) {
          resolveLocal();
          throw error;
        }
      })();
      return trackPersistence(
        taskId,
        local,
        operation,
      );
    },
    [conversationPersistence, setTasks, tasks, trackPersistence],
  );

  const reset = useCallback(() => {
    setTasks([]);
    setPersistedTaskIds(new Set());
  }, [setTasks]);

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
