import {
  useCallback,
  useReducer,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from 'react';
import { createChatRecovery } from './chatRecovery';
import { generateId } from '@repo/shared';
import type { AgentModelSummary } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import {
  createAiTask,
  selectAiTaskModel,
  type AiChatAgentActivity,
  type AiChatMessage,
  type AiChatTimingActivity,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { SteerCanvasWork } from '@/features/conversations/application/createConversationApplication';
import type { EditorConversationPersistence } from '@/features/conversations';
import {
  useConversationAgentRuns,
  type ConversationAgentRun,
} from './useConversationAgentRuns';

interface AiChatTaskCollection {
  readonly tasks: readonly AiTask[];
  readonly initialSelectedTaskId?: string;
  readonly recoverySaveError: string | null;
  reviewPendingMessage(taskId: string, messageId: string): void;
  create(): string | null;
  createAndSend(content: string): string | null;
  rename(taskId: string, title: string): void;
  duplicate(taskId: string): void;
  selectModel(taskId: string, model: string): void;
  recordPrompt(
    taskId: string,
    content: string,
    attachments?: readonly AiAttachmentRef[],
  ): void;
  recordAssistantMessage(
    taskId: string,
    message: Readonly<Pick<AiChatMessage, 'id' | 'content' | 'activity'>>,
  ): void;
  updateAgentActivity(
    taskId: string,
    messageId: string,
    agents: AiChatAgentActivity['agents'],
  ): void;
  updateTimingActivity(
    taskId: string,
    messageId: string,
    activity: AiChatTimingActivity,
  ): void;
  remove(
    taskId: string,
    onRemoved: (fallbackTaskId: string | null) => void,
  ): Promise<boolean>;
  sendMessage(taskId: string, content: string): Promise<boolean>;
  draft(taskId: string): AiChatDraft;
  updateDraft(taskId: string, update: SetStateAction<AiChatDraft>): void;
  pendingMessages(taskId: string): readonly PendingAgentMessage[];
  agentRun(taskId: string): ConversationAgentRun;
  reset(): void;
}

export interface AiChatDraft {
  readonly attachmentNotice?: string;
  readonly text: string;
  readonly attachments: readonly AiAttachmentRef[];
}
const EMPTY_DRAFT: AiChatDraft = { text: '', attachments: [] };

export interface PendingAgentMessage {
  readonly delivery?: 'queued' | 'failed' | 'recovered';
  readonly error?: string;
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
  | { readonly type: 'reset' }
  | {
      readonly type: 'replace-scope';
      readonly tasks: readonly AiTask[];
      readonly localTasks: readonly AiTask[];
    };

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
    case 'replace-scope': {
      const ids = new Set(action.tasks.map((task) => task.id));
      return {
        ...initialAiChatTasksState(action.tasks),
        tasks: [
          ...action.localTasks.filter((task) => !ids.has(task.id)),
          ...action.tasks,
        ],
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
  connectCanvasWorkScope,
  steerCanvasWork,
}: {
  availableModels: readonly AgentModelSummary[];
  conversationPersistence?: EditorConversationPersistence;
  steerCanvasWork?: SteerCanvasWork;
  connectCanvasWorkScope?: (
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ) => Promise<void>;
}): AiChatTaskCollection {
  const observedPersistedTasks =
    conversationPersistence?.initialTasks ?? EMPTY_PERSISTED_TASKS;
  const knownTasksRef = useRef(observedPersistedTasks);
  knownTasksRef.current = observedPersistedTasks;
  const recovery = useMemo(
    () =>
      createChatRecovery(
        conversationPersistence?.workspaceId,
        () => knownTasksRef.current,
      ),
    [conversationPersistence?.workspaceId],
  );
  const [observedRecovery, setObservedRecovery] = useState(recovery);
  const recoveryState = useSyncExternalStore(
    recovery.subscribe,
    recovery.getSnapshot,
    recovery.getSnapshot,
  );
  const [taskState, dispatchTasks] = useReducer(
    reduceAiChatTasks,
    observedPersistedTasks,
    (observed) => {
      const initial = initialAiChatTasksState(observed);
      const ids = new Set(observed.map((task) => task.id));
      return {
        ...initial,
        tasks: [
          ...recoveryState.localTasks.filter((task) => !ids.has(task.id)),
          ...initial.tasks,
        ],
      };
    },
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
  const deliveryControllersByTaskId = useRef(
    new Map<string, Set<AbortController>>(),
  );
  const submissionControllersByTaskId = useRef(
    new Map<string, AbortController>(),
  );
  const pendingMessagesByTaskId = recoveryState.pending;
  const setPendingMessagesByTaskId = recovery.setPending;
  const drafts = recoveryState.drafts;
  const setDrafts = recovery.setDrafts;
  const draft = useCallback(
    (taskId: string) => drafts[taskId] ?? EMPTY_DRAFT,
    [drafts],
  );
  const updateDraft = useCallback(
    (taskId: string, update: SetStateAction<AiChatDraft>) => {
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!task) return;
      recovery.rememberTask(task, !persistedTaskIds.has(taskId));
      setDrafts((current) => ({
        ...current,
        [taskId]:
          typeof update === 'function'
            ? update(current[taskId] ?? EMPTY_DRAFT)
            : update,
      }));
    },
    [tasks, persistedTaskIds, recovery, setDrafts],
  );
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
    [setPendingMessagesByTaskId],
  );

  if (observedRecovery !== recovery) {
    setObservedRecovery(recovery);
    dispatchTasks({
      type: 'replace-scope',
      tasks: observedPersistedTasks,
      localTasks: recoveryState.localTasks,
    });
  } else if (taskState.observedPersistedTasks !== observedPersistedTasks) {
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

  const createTask = useCallback(() => {
    const task = createAiTask({
      id: `task-${generateId()}`,
      availableModels,
    });
    if (task === null) return null;
    setTasks((current) => [task, ...current]);
    return task;
  }, [availableModels, setTasks]);

  const create = useCallback(() => createTask()?.id ?? null, [createTask]);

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
            activity:
              message.activity?.kind === 'run-timing' &&
              message.activity.status === 'working'
                ? { ...message.activity, status: 'stopped' }
                : message.activity,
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

  const recordPrompt = useCallback(
    (
      taskId: string,
      content: string,
      attachments: readonly AiAttachmentRef[] = [],
    ) => {
      const nextContent = content.trim();
      if (!nextContent && attachments.length === 0) return;
      setTasks((current) =>
        current.map((task) => {
          if (task.id !== taskId) return task;
          const messageId = `message-${generateId()}`;
          return {
            ...task,
            messages: [
              ...task.messages,
              {
                id: messageId,
                turnId: `local-turn-${messageId}`,
                role: 'user',
                content: nextContent,
                ...(attachments.length > 0
                  ? {
                      attachments: attachments.map((attachment) => ({
                        ...attachment,
                      })),
                    }
                  : {}),
              },
            ],
          };
        }),
      );
    },
    [setTasks],
  );

  const recordAssistantMessage = useCallback(
    (
      taskId: string,
      message: Readonly<Pick<AiChatMessage, 'id' | 'content' | 'activity'>>,
    ) => {
      setTasks((current) =>
        current.map((task) => {
          if (task.id !== taskId) return task;
          const latestUserTurnId = [...task.messages]
            .reverse()
            .find((candidate) => candidate.role === 'user')?.turnId;
          return {
            ...task,
            messages: [
              ...task.messages,
              {
                id: message.id,
                turnId: latestUserTurnId ?? `local-turn-${message.id}`,
                role: 'assistant',
                content: message.content,
                ...(message.activity ? { activity: message.activity } : {}),
              },
            ],
          };
        }),
      );
    },
    [setTasks],
  );

  const updateAgentActivity = useCallback(
    (
      taskId: string,
      messageId: string,
      agents: AiChatAgentActivity['agents'],
    ) => {
      setTasks((current) =>
        current.map((task) =>
          task.id !== taskId
            ? task
            : {
                ...task,
                messages: task.messages.map((message) =>
                  message.id !== messageId ||
                  message.activity?.kind !== 'agent-progress'
                    ? message
                    : {
                        ...message,
                        activity: {
                          kind: 'agent-progress',
                          agents: agents.map((agent) => ({ ...agent })),
                        },
                      },
                ),
              },
        ),
      );
    },
    [setTasks],
  );

  const updateTimingActivity = useCallback(
    (taskId: string, messageId: string, activity: AiChatTimingActivity) => {
      setTasks((current) =>
        current.map((task) =>
          task.id !== taskId
            ? task
            : {
                ...task,
                messages: task.messages.map((message) =>
                  message.id !== messageId ||
                  message.activity?.kind !== 'run-timing'
                    ? message
                    : { ...message, activity: { ...activity } },
                ),
              },
        ),
      );
    },
    [setTasks],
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
        for (const controller of deliveryControllersByTaskId.current.get(
          taskId,
        ) ?? [])
          controller.abort('conversation-removed');
        deliveryControllersByTaskId.current.delete(taskId);
        submissionControllersByTaskId.current
          .get(taskId)
          ?.abort('conversation-removed');
        submissionControllersByTaskId.current.delete(taskId);
        agentRuns.remove(taskId);
        setPendingMessagesByTaskId((current) => {
          if (!(taskId in current)) return current;
          const next = { ...current };
          delete next[taskId];
          return next;
        });
        recovery.removeTask(taskId);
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
    [
      agentRuns,
      conversationPersistence,
      persistedTaskIds,
      tasks,
      recovery,
      setPendingMessagesByTaskId,
    ],
  );

  const sendToTask = useCallback(
    async (task: AiTask, content: string) => {
      const taskId = task.id;
      const nextContent = content.trim();
      if (!nextContent || !conversationPersistence) return false;
      recovery.rememberTask(task, !persistedTaskIds.has(taskId));
      const liveState = agentRuns.get(taskId).state;
      const startsNewRun = liveState.kind !== 'running';
      const submissionController = new AbortController();
      const deliveries =
        deliveryControllersByTaskId.current.get(taskId) ??
        new Set<AbortController>();
      deliveries.add(submissionController);
      deliveryControllersByTaskId.current.set(taskId, deliveries);
      if (startsNewRun) {
        submissionControllersByTaskId.current.set(taskId, submissionController);
      }
      const clientMessageId = `message-${generateId()}`;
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
      let queued = false;
      let notifyQueued!: (accepted: boolean) => void;
      const queuedAcceptance = new Promise<boolean>((resolve) => {
        notifyQueued = resolve;
      });
      const operation = (async () => {
        let sawTerminalEvent = false;
        const specializedWorkConnection = new AbortController();
        const specializedWorkConnectionTasks = new Set<Promise<void>>();
        const cancelCanvasWork = () => {
          if (
            submissionController?.signal.reason === 'user-cancelled' &&
            !specializedWorkConnection.signal.aborted
          ) {
            specializedWorkConnection.abort('cancelled');
          }
        };
        submissionController?.signal.addEventListener(
          'abort',
          cancelCanvasWork,
          { once: true },
        );
        if (submissionController?.signal.aborted) cancelCanvasWork();
        let acceptedNewTurn = false;
        try {
          const completedTask = await conversationPersistence.sendMessage(
            task,
            nextContent,
            (acceptedTask) => {
              acceptedNewTurn = true;
              recovery.rememberTask(acceptedTask, false);
              submissionControllersByTaskId.current.set(
                taskId,
                submissionController,
              );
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
                connectCanvasWorkScope === undefined
              ) {
                return;
              }
              const task = connectCanvasWorkScope(
                opened,
                specializedWorkConnection.signal,
              ).catch(() => undefined);
              specializedWorkConnectionTasks.add(task);
              void task.finally(() =>
                specializedWorkConnectionTasks.delete(task),
              );
            },
            clientMessageId,
            submissionController.signal,
            {
              steerCanvasWork,
              onQueued: () => {
                queued = true;
                setPendingMessagesByTaskId((current) => ({
                  ...current,
                  [taskId]: (current[taskId] ?? []).map((message) =>
                    message.id === clientMessageId
                      ? { ...message, delivery: 'queued' }
                      : message,
                  ),
                }));
                notifyQueued(true);
              },
            },
          );
          setTasks((current) =>
            current.map((candidate) => {
              if (candidate.id !== taskId) return candidate;
              const ids = new Set(
                completedTask.messages.map((message) => message.id),
              );
              return {
                ...completedTask,
                messages: [
                  ...completedTask.messages,
                  ...candidate.messages.filter(
                    (message) => !ids.has(message.id),
                  ),
                ],
              };
            }),
          );
          if (
            completedTask.messages.some(
              (message) => message.id === clientMessageId,
            )
          )
            removePendingMessage(taskId, clientMessageId);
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
          if (clientMessageId) {
            if (queued) {
              setPendingMessagesByTaskId((current) => ({
                ...current,
                [taskId]: (current[taskId] ?? []).map((message) =>
                  message.id === clientMessageId
                    ? {
                        ...message,
                        delivery: 'failed',
                        error:
                          error instanceof Error
                            ? error.message
                            : 'Queued message could not be sent',
                      }
                    : message,
                ),
              }));
            } else removePendingMessage(taskId, clientMessageId);
          }
          if (acceptedNewTurn) {
            agentRuns.fail(
              taskId,
              error instanceof Error
                ? error.message
                : 'Agent run failed. Try again.',
            );
          }
          if (queued) return false;
          throw error;
        } finally {
          deliveries.delete(submissionController);
          if (
            deliveries.size === 0 &&
            deliveryControllersByTaskId.current.get(taskId) === deliveries
          )
            deliveryControllersByTaskId.current.delete(taskId);
          if (
            submissionController &&
            submissionControllersByTaskId.current.get(taskId) ===
              submissionController
          ) {
            submissionControllersByTaskId.current.delete(taskId);
          }
          submissionController?.signal.removeEventListener(
            'abort',
            cancelCanvasWork,
          );
          if (!specializedWorkConnection.signal.aborted) {
            specializedWorkConnection.abort('disconnected');
          }
          await Promise.allSettled(specializedWorkConnectionTasks);
        }
      })();
      return Promise.race([
        trackPersistence(taskId, local, operation),
        queuedAcceptance,
      ]);
    },
    [
      agentRuns,
      conversationPersistence,
      recovery,
      persistedTaskIds,
      setPendingMessagesByTaskId,
      setTasks,
      connectCanvasWorkScope,
      steerCanvasWork,
      removePendingMessage,
      trackPersistence,
    ],
  );

  const sendMessage = useCallback(
    async (taskId: string, content: string) => {
      const task = tasks.find((candidate) => candidate.id === taskId);
      return task ? sendToTask(task, content) : false;
    },
    [tasks, sendToTask],
  );

  const createAndSend = useCallback(
    (content: string): string | null => {
      if (!content.trim() || !conversationPersistence) return null;
      const task = createTask();
      if (task === null) return null;
      // The new task is not in this render's state yet. Deliver the task itself
      // through the normal persistence/runtime path in the submitting event.
      void sendToTask(task, content).catch((error: unknown) => {
        setDrafts((current) => ({
          ...current,
          [task.id]: {
            ...(current[task.id] ?? EMPTY_DRAFT),
            text: current[task.id]?.text || content,
          },
        }));
        agentRuns.fail(
          task.id,
          error instanceof Error ? error.message : 'Message could not be sent',
        );
      });
      return task.id;
    },
    [conversationPersistence, createTask, sendToTask, setDrafts, agentRuns],
  );

  const reset = useCallback(() => {
    for (const controllers of deliveryControllersByTaskId.current.values())
      for (const controller of controllers) controller.abort('workspace-reset');
    deliveryControllersByTaskId.current.clear();
    for (const controller of submissionControllersByTaskId.current.values()) {
      controller.abort('workspace-reset');
    }
    submissionControllersByTaskId.current.clear();
    dispatchTasks({ type: 'reset' });
    agentRuns.resetAll();
    recovery.clear();
  }, [agentRuns, recovery]);

  const pendingMessages = useCallback(
    (taskId: string) => {
      const deliveredIds = new Set(
        tasks
          .find((task) => task.id === taskId)
          ?.messages.filter((message) => message.role === 'user')
          .map((message) => message.id),
      );
      return (pendingMessagesByTaskId[taskId] ?? []).filter(
        (message) => !deliveredIds.has(message.id),
      );
    },
    [pendingMessagesByTaskId, tasks],
  );

  const cancelRun = useCallback((taskId: string) => {
    const controller = submissionControllersByTaskId.current.get(taskId);
    if (!controller || controller.signal.aborted) return false;
    controller.abort('user-cancelled');
    return true;
  }, []);

  const agentRun = useCallback(
    (taskId: string): ConversationAgentRun => ({
      ...agentRuns.get(taskId),
      cancel: () => cancelRun(taskId),
    }),
    [agentRuns, cancelRun],
  );

  return {
    tasks,
    initialSelectedTaskId,
    recoverySaveError: recoveryState.saveError,
    reviewPendingMessage: recovery.reviewMessage,
    create,
    createAndSend,
    rename,
    duplicate,
    selectModel,
    recordPrompt,
    recordAssistantMessage,
    updateAgentActivity,
    updateTimingActivity,
    remove,
    sendMessage,
    pendingMessages,
    draft,
    updateDraft,
    agentRun,
    reset,
  };
}
