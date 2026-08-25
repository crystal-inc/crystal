import {
  useCallback,
  useReducer,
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
import type { AgentRunEvent } from '@repo/api-contracts';
import {
  createAgentRunProjector,
  isAgentNodeTerminal,
} from '@/features/ai-agent/agentRunProjection';
import type {
  AgentRunProjection,
  LiveAgentRunState,
} from '@/features/ai-agent/agentRunState';
import { apiClient } from '@/shared/api/client';

export interface ConversationAgentRun {
  readonly state: LiveAgentRunState;
  stop(nodeId: string): Promise<boolean>;
  reset(): void;
}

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
  agentRun(taskId: string): ConversationAgentRun;
  reset(): void;
}

interface PendingTaskPersistence {
  readonly local: Promise<void>;
  readonly operation: Promise<boolean>;
}

const EMPTY_PERSISTED_TASKS: readonly AiTask[] = [];
const IDLE_AGENT_RUN = { kind: 'idle' } as const;

interface AgentRunAccumulator {
  readonly projector: ReturnType<typeof createAgentRunProjector>;
  settledOutcome: 'completed' | 'failed' | 'interrupted' | null;
}

interface AiChatTasksState {
  readonly tasks: readonly AiTask[];
  readonly persistedTaskIds: ReadonlySet<string>;
  readonly observedPersistedTasks: readonly AiTask[];
}

type AiChatTasksAction =
  | {
      readonly type: 'observe-persisted';
      readonly tasks: readonly AiTask[];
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
): readonly AiTask[] {
  const observedIds = new Set(observed.map((task) => task.id));
  const local = current.filter(
    (task) => !currentPersistedIds.has(task.id) && !observedIds.has(task.id),
  );
  return [...local, ...observed];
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
    persistedTaskIds: new Set(
      observedPersistedTasks.map((task) => task.id),
    ),
    observedPersistedTasks,
  };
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
  const [agentRunStates, setAgentRunStates] = useState<
    Readonly<Record<string, LiveAgentRunState>>
  >({});
  const agentRunAccumulators = useRef(new Map<string, AgentRunAccumulator>());

  const beginAgentRun = useCallback((taskId: string) => {
    agentRunAccumulators.current.delete(taskId);
    setAgentRunStates((current) => ({
      ...current,
      [taskId]: { kind: 'running', projection: null },
    }));
  }, []);

  const observeAgentRun = useCallback((taskId: string, event: AgentRunEvent) => {
    let accumulator = agentRunAccumulators.current.get(taskId);
    if (!accumulator) {
      accumulator = {
        projector: createAgentRunProjector(),
        settledOutcome: null,
      };
      agentRunAccumulators.current.set(taskId, accumulator);
    }
    const projection = accumulator.projector.apply(event);
    if (event.kind === 'run.terminal') {
      accumulator.settledOutcome = event.outcome;
    }
    const next: LiveAgentRunState =
      accumulator.settledOutcome !== null &&
      projection !== null &&
      accumulator.projector.isRecursivelyTerminal()
        ? {
            kind: 'terminal',
            outcome: accumulator.settledOutcome,
            projection,
          }
        : { kind: 'running', projection };
    setAgentRunStates((current) => ({ ...current, [taskId]: next }));
  }, []);

  const failAgentRun = useCallback((taskId: string, message: string) => {
    setAgentRunStates((current) => {
      const state = current[taskId];
      const projection: AgentRunProjection | null =
        state && state.kind !== 'idle' ? state.projection : null;
      return {
        ...current,
        [taskId]: { kind: 'failed', projection, message },
      };
    });
  }, []);

  if (taskState.observedPersistedTasks !== observedPersistedTasks) {
    dispatchTasks({ type: 'observe-persisted', tasks: observedPersistedTasks });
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
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index === -1) return false;
      const fallbackTaskId = tasks.filter((task) => task.id !== taskId)[
        Math.min(index, tasks.length - 2)
      ]?.id ?? null;
      const pendingPersistence = pendingPersistenceByTaskId.current.get(taskId);
      if (pendingPersistence) await pendingPersistence.local;
      const removeProjection = () => {
        agentRunAccumulators.current.delete(taskId);
        setAgentRunStates((current) => {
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
    [conversationPersistence, persistedTaskIds, tasks],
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
          dispatchTasks({ type: 'mark-persisted', taskId });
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
        let sawTerminalEvent = false;
        beginAgentRun(taskId);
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
              dispatchTasks({ type: 'mark-persisted', taskId });
              resolveLocal();
            },
            (event) => {
              if (event.kind === 'run.terminal') sawTerminalEvent = true;
              observeAgentRun(taskId, event);
            },
          );
          setTasks((current) =>
            current.map((candidate) =>
              candidate.id === taskId ? completedTask : candidate,
            ),
          );
          if (!sawTerminalEvent) {
            failAgentRun(
              taskId,
              'Agent run ended without a terminal lifecycle event.',
            );
          }
          resolveLocal();
          return true;
        } catch (error) {
          resolveLocal();
          failAgentRun(
            taskId,
            error instanceof Error
              ? error.message
              : 'Agent run failed. Try again.',
          );
          throw error;
        }
      })();
      return trackPersistence(
        taskId,
        local,
        operation,
      );
    },
    [
      beginAgentRun,
      conversationPersistence,
      failAgentRun,
      observeAgentRun,
      setTasks,
      tasks,
      trackPersistence,
    ],
  );

  const stopAgentNode = useCallback(
    async (taskId: string, nodeId: string) => {
      const state = agentRunStates[taskId];
      if (state?.kind !== 'running' || state.projection === null) return false;
      const node = state.projection.nodes[nodeId];
      if (
        !node ||
        isAgentNodeTerminal(node.status) ||
        !node.capabilities.targetedStop
      ) {
        return false;
      }
      try {
        return await apiClient.ai.stopNode({
          runId: state.projection.runId,
          nodeId,
        });
      } catch {
        return false;
      }
    },
    [agentRunStates],
  );

  const resetAgentRun = useCallback((taskId: string) => {
    agentRunAccumulators.current.delete(taskId);
    setAgentRunStates((current) => {
      const { [taskId]: _removed, ...remaining } = current;
      return remaining;
    });
  }, []);

  const agentRun = useCallback(
    (taskId: string): ConversationAgentRun => ({
      state: agentRunStates[taskId] ?? IDLE_AGENT_RUN,
      stop: (nodeId) => stopAgentNode(taskId, nodeId),
      reset: () => resetAgentRun(taskId),
    }),
    [agentRunStates, resetAgentRun, stopAgentNode],
  );

  const reset = useCallback(() => {
    dispatchTasks({ type: 'reset' });
    agentRunAccumulators.current.clear();
    setAgentRunStates({});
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
    agentRun,
    reset,
  };
}
