import {
  useCallback,
  useReducer,
  useRef,
  useState,
  type SetStateAction,
} from 'react';
import { generateId } from '@repo/shared';
import type { AgentModelSummary } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import {
  createAiTask,
  selectAiTaskModel,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';
import {
  useConversationAgentRuns,
  type ConversationAgentRun,
} from './useConversationAgentRuns';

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
  sendMessage(taskId: string, content: string): Promise<boolean>;
  pendingMessages(taskId: string): readonly PendingAgentMessage[];
  agentRun(taskId: string): ConversationAgentRun;
  reset(): void;
}

export interface PendingAgentMessage {
  readonly id: string;
  readonly role: 'user';
  readonly content: string;
}

interface PendingTaskPersistence {
  readonly local: Promise<void>;
  readonly operation: Promise<boolean>;
}

const EMPTY_PERSISTED_TASKS: readonly AiTask[] = [];
interface AiChatTasksState {
  readonly tasks: readonly AiTask[];
  readonly persistedTaskIds: ReadonlySet<string>;
  readonly observedPersistedTasks: readonly AiTask[];
}

type AiChatTasksAction =
  | {
      readonly type: 'observe-persisted';
      readonly tasks: readonly AiTask[];
      readonly locallyOwnedTaskIds: ReadonlySet<string>;
    }
  | {
      readonly type: 'update-tasks';
      readonly update: SetStateAction<readonly AiTask[]>;
    }
  | { readonly type: 'mark-persisted'; readonly taskId: string }
  | { readonly type: 'remove-task'; readonly taskId: string }
  | { readonly type: 'reset' };

function reconcilePersistedTasks(
  current: readonly AiTask[],
  currentPersistedIds: ReadonlySet<string>,
  observed: readonly AiTask[],
  locallyOwnedTaskIds: ReadonlySet<string>,
): readonly AiTask[] {
  const currentById = new Map(current.map((task) => [task.id, task]));
  const observedIds = new Set(observed.map((task) => task.id));
  const local = current.filter(
    (task) => !currentPersistedIds.has(task.id) && !observedIds.has(task.id),
  );
  return [
    ...local,
    ...observed.map((task) =>
      locallyOwnedTaskIds.has(task.id)
        ? (currentById.get(task.id) ?? task)
        : task,
    ),
  ];
}

function reduceAiChatTasks(
  state: AiChatTasksState,
  action: AiChatTasksAction,
): AiChatTasksState {
  switch (action.type) {
    case 'observe-persisted':
      return {
        tasks: reconcilePersistedTasks(
          state.tasks,
          state.persistedTaskIds,
          action.tasks,
          action.locallyOwnedTaskIds,
        ),
        persistedTaskIds: new Set(action.tasks.map((task) => task.id)),
        observedPersistedTasks: action.tasks,
      };
    case 'update-tasks':
      return {
        ...state,
        tasks:
          typeof action.update === 'function'
            ? action.update(state.tasks)
            : action.update,
      };
    case 'mark-persisted':
      return state.persistedTaskIds.has(action.taskId)
        ? state
        : {
            ...state,
            persistedTaskIds: new Set(state.persistedTaskIds).add(
              action.taskId,
            ),
          };
    case 'remove-task': {
      const persistedTaskIds = new Set(state.persistedTaskIds);
      persistedTaskIds.delete(action.taskId);
      return {
        ...state,
        tasks: state.tasks.filter((task) => task.id !== action.taskId),
        persistedTaskIds,
      };
    }
    case 'reset':
      return {
        tasks: [],
        persistedTaskIds: new Set(),
        observedPersistedTasks: state.observedPersistedTasks,
      };
  }
}

function initialAiChatTasksState(
  observedPersistedTasks: readonly AiTask[],
): AiChatTasksState {
  return {
    tasks: observedPersistedTasks,
    persistedTaskIds: new Set(observedPersistedTasks.map((task) => task.id)),
    observedPersistedTasks,
  };
}

/** Owns the editor chat projection; the layout only chooses which panel is visible. */
export function useAiChatTasks({
  availableModels,
  conversationPersistence,
  connectSpecializedWorkScope,
}: {
  availableModels: readonly AgentModelSummary[];
  conversationPersistence?: EditorConversationPersistence;
  connectSpecializedWorkScope?: (
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ) => Promise<void>;
}): AiChatTaskCollection {
  const observedPersistedTasks =
    conversationPersistence?.initialTasks ?? EMPTY_PERSISTED_TASKS;
  const [taskState, dispatchTasks] = useReducer(
    reduceAiChatTasks,
    observedPersistedTasks,
    initialAiChatTasksState,
  );
  const { tasks, persistedTaskIds } = taskState;
  const setTasks = useCallback(
    (update: SetStateAction<readonly AiTask[]>) =>
      dispatchTasks({ type: 'update-tasks', update }),
    [],
  );
  const pendingPersistenceByTaskId = useRef(
    new Map<string, PendingTaskPersistence>(),
  );
  const [pendingMessagesByTaskId, setPendingMessagesByTaskId] = useState<
    Readonly<Record<string, readonly PendingAgentMessage[]>>
  >({});
  const agentRuns = useConversationAgentRuns();
  const removePendingMessage = useCallback(
    (taskId: string, messageId: string) => {
      setPendingMessagesByTaskId((current) => {
        const messages = current[taskId];
        if (!messages?.some((message) => message.id === messageId)) {
          return current;
        }
        const remaining = messages.filter(
          (message) => message.id !== messageId,
        );
        if (remaining.length > 0) {
          return { ...current, [taskId]: remaining };
        }
        const next = { ...current };
        delete next[taskId];
        return next;
      });
    },
    [],
  );

  if (taskState.observedPersistedTasks !== observedPersistedTasks) {
    dispatchTasks({
      type: 'observe-persisted',
      tasks: observedPersistedTasks,
      locallyOwnedTaskIds: new Set(pendingPersistenceByTaskId.current.keys()),
    });
  }
  const trackPersistence = useCallback(
    (
      taskId: string,
      local: Promise<void>,
      operation: Promise<boolean>,
    ): Promise<boolean> => {
      if (pendingPersistenceByTaskId.current.has(taskId)) return operation;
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
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index === -1) return false;
      const fallbackTaskId =
        tasks.filter((task) => task.id !== taskId)[
          Math.min(index, tasks.length - 2)
        ]?.id ?? null;
      const pendingPersistence = pendingPersistenceByTaskId.current.get(taskId);
      if (pendingPersistence) await pendingPersistence.local;
      const removeProjection = () => {
        agentRuns.remove(taskId);
        setPendingMessagesByTaskId((current) => {
          if (!(taskId in current)) return current;
          const next = { ...current };
          delete next[taskId];
          return next;
        });
        dispatchTasks({ type: 'remove-task', taskId });
        onRemoved(fallbackTaskId);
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
    [agentRuns, conversationPersistence, persistedTaskIds, tasks],
  );

  const sendMessage = useCallback(
    async (taskId: string, content: string) => {
      const nextContent = content.trim();
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!nextContent || !task || !conversationPersistence) return false;
      const liveState = agentRuns.get(taskId).state;
      const liveRoot =
        liveState.kind === 'running' && liveState.projection !== null
          ? liveState.projection.nodes[liveState.projection.rootNodeId]
          : undefined;
      const clientMessageId =
        liveRoot?.capabilities.directInput === true
          ? `message-${generateId()}`
          : undefined;
      if (clientMessageId) {
        setPendingMessagesByTaskId((current) => ({
          ...current,
          [taskId]: [
            ...(current[taskId] ?? []),
            {
              id: clientMessageId,
              role: 'user',
              content: nextContent,
            },
          ],
        }));
      }
      let resolveLocal!: () => void;
      const local = new Promise<void>((resolve) => {
        resolveLocal = resolve;
      });
      const operation = (async () => {
        let sawTerminalEvent = false;
        const specializedWorkConnection = new AbortController();
        const specializedWorkConnectionTasks = new Set<Promise<void>>();
        let acceptedNewTurn = false;
        try {
          const completedTask = await conversationPersistence.sendMessage(
            task,
            nextContent,
            (acceptedTask) => {
              acceptedNewTurn = true;
              if (clientMessageId) {
                removePendingMessage(taskId, clientMessageId);
              }
              agentRuns.begin(taskId);
              setTasks((current) =>
                current.map((candidate) =>
                  candidate.id === taskId ? acceptedTask : candidate,
                ),
              );
              dispatchTasks({ type: 'mark-persisted', taskId });
              resolveLocal();
            },
            (event) => {
              if (event.kind === 'run.terminal') sawTerminalEvent = true;
              agentRuns.observe(taskId, event);
              if (
                clientMessageId &&
                event.kind === 'transcript.upserted' &&
                event.item.kind === 'message' &&
                event.item.role === 'user' &&
                event.item.id === clientMessageId
              ) {
                removePendingMessage(taskId, clientMessageId);
              }
            },
            (opened) => {
              if (
                opened.scope.conversationId !== taskId ||
                connectSpecializedWorkScope === undefined
              ) {
                return;
              }
              const task = connectSpecializedWorkScope(
                opened,
                specializedWorkConnection.signal,
              ).catch(() => undefined);
              specializedWorkConnectionTasks.add(task);
              void task.finally(() =>
                specializedWorkConnectionTasks.delete(task),
              );
            },
            clientMessageId,
          );
          setTasks((current) =>
            current.map((candidate) => {
              if (candidate.id !== taskId) return candidate;
              if (acceptedNewTurn) {
                const completedMessageIds = new Set(
                  completedTask.messages.map((message) => message.id),
                );
                return {
                  ...completedTask,
                  messages: [
                    ...completedTask.messages,
                    ...candidate.messages.filter(
                      (message) => !completedMessageIds.has(message.id),
                    ),
                  ],
                };
              }
              return candidate;
            }),
          );
          if (acceptedNewTurn && !sawTerminalEvent) {
            agentRuns.fail(
              taskId,
              'Agent run ended without a terminal lifecycle event.',
            );
          }
          resolveLocal();
          return true;
        } catch (error) {
          resolveLocal();
          if (clientMessageId) removePendingMessage(taskId, clientMessageId);
          if (acceptedNewTurn) {
            agentRuns.fail(
              taskId,
              error instanceof Error
                ? error.message
                : 'Agent run failed. Try again.',
            );
          }
          throw error;
        } finally {
          specializedWorkConnection.abort('disconnected');
          await Promise.allSettled(specializedWorkConnectionTasks);
        }
      })();
      return trackPersistence(taskId, local, operation);
    },
    [
      agentRuns,
      conversationPersistence,
      setTasks,
      connectSpecializedWorkScope,
      removePendingMessage,
      tasks,
      trackPersistence,
    ],
  );

  const reset = useCallback(() => {
    dispatchTasks({ type: 'reset' });
    agentRuns.resetAll();
    setPendingMessagesByTaskId({});
  }, [agentRuns]);

  const pendingMessages = useCallback(
    (taskId: string) => pendingMessagesByTaskId[taskId] ?? [],
    [pendingMessagesByTaskId],
  );

  return {
    tasks,
    initialSelectedTaskId,
    create,
    rename,
    duplicate,
    selectModel,
    remove,
    sendMessage,
    pendingMessages,
    agentRun: agentRuns.get,
    reset,
  };
}
