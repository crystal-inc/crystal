import {
  createContext,
  use,
  useCallback,
  useMemo,
  useState,
  type SetStateAction,
} from 'react';
import type { SteerCanvasWork } from '@/features/conversations/application/createConversationApplication';
import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import type {
  AiChatAgentActivity,
  AiChatMessage,
  AiChatTimingActivity,
  AiTask,
} from '@/features/ai-agent/domain/aiTask';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { EditorConversationPersistence } from '@/features/conversations';
import {
  useAiChatTasks,
  type PendingAgentMessage,
  type AiChatDraft,
} from '@/features/editor/ai-chat/useAiChatTasks';
import type { ConversationAgentRun } from '@/features/editor/ai-chat/useConversationAgentRuns';

const EMPTY_AGENT_AVAILABILITY_DIAGNOSTICS: readonly AgentAvailabilityDiagnostic[] =
  [];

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
  readonly recoverySaveError: string | null;
  reviewPendingMessage(taskId: string, messageId: string): void;
  readonly canCreateTask: boolean;
  readonly agentAvailabilityDiagnostics: readonly AgentAvailabilityDiagnostic[];
  createTask(): string | null;
  createTaskAndSend(content: string): boolean;
  selectTask(taskId: string): void;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showTokens(): void;
  renameTask(taskId: string, title: string): void;
  duplicateTask(taskId: string): void;
  selectTaskModel(taskId: string, model: string): void;
  removeTask(taskId: string, onLocalDeleted?: () => void): Promise<boolean>;
  sendMessage(taskId: string, content: string): Promise<boolean> | boolean;
  draft(taskId: string): AiChatDraft;
  updateDraft(taskId: string, update: SetStateAction<AiChatDraft>): void;
  pendingMessages(taskId: string): readonly PendingAgentMessage[];
  agentRun(taskId: string): ConversationAgentRun;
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
  reset(): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  readonly availableModels: readonly AgentModelSummary[];
  readonly agentAvailabilityDiagnostics?: readonly AgentAvailabilityDiagnostic[];
  toggle(): void;
  readonly conversationPersistence?: EditorConversationPersistence;
  readonly steerCanvasWork?: SteerCanvasWork;
  readonly connectCanvasWorkScope?: (
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ) => Promise<void>;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
  availableModels,
  agentAvailabilityDiagnostics = EMPTY_AGENT_AVAILABILITY_DIAGNOSTICS,
  conversationPersistence,
  connectCanvasWorkScope,
  steerCanvasWork,
}: WorkSpacePanelControls): WorkSpaceValue {
  const chatTasks = useAiChatTasks({
    availableModels,
    conversationPersistence,
    connectCanvasWorkScope,
    steerCanvasWork,
  });
  const [view, setView] = useState<WorkSpaceView>(() =>
    chatTasks.initialSelectedTaskId
      ? { kind: 'chat', taskId: chatTasks.initialSelectedTaskId }
      : { kind: 'tokens' },
  );

  const ensureOpen = useCallback(() => {
    if (!open) toggle();
  }, [open, toggle]);

  const createTask = useCallback(() => {
    const taskId = chatTasks.create();
    if (taskId === null) return null;
    setView({ kind: 'chat', taskId });
    ensureOpen();
    return taskId;
  }, [chatTasks, ensureOpen]);

  const createTaskAndSend = useCallback(
    (content: string): boolean => {
      const taskId = chatTasks.createAndSend(content);
      if (taskId === null) return false;
      setView({ kind: 'chat', taskId });
      ensureOpen();
      return true;
    },
    [chatTasks, ensureOpen],
  );

  const selectTask = useCallback(
    (taskId: string) => {
      if (!chatTasks.tasks.some((task) => task.id === taskId)) return;
      setView({ kind: 'chat', taskId });
      ensureOpen();
    },
    [chatTasks.tasks, ensureOpen],
  );

  const showTokens = useCallback(() => {
    if (open && view.kind === 'tokens') {
      toggle();
      return;
    }
    setView({ kind: 'tokens' });
    ensureOpen();
  }, [ensureOpen, open, toggle, view.kind]);

  const removeTask = useCallback(
    (taskId: string, onLocalDeleted?: () => void) =>
      chatTasks
        .remove(taskId, (fallbackTaskId) => {
          setView((current) =>
            current.kind !== 'chat' || current.taskId !== taskId
              ? current
              : fallbackTaskId
                ? { kind: 'chat', taskId: fallbackTaskId }
                : { kind: 'tokens' },
          );
          onLocalDeleted?.();
        })
        .catch(() => false),
    [chatTasks],
  );

  const reset = useCallback(() => {
    chatTasks.reset();
    setView({ kind: 'tokens' });
  }, [chatTasks]);

  return useMemo(
    () => ({
      open,
      view,
      tasks: chatTasks.tasks,
      recoverySaveError: chatTasks.recoverySaveError,
      reviewPendingMessage: chatTasks.reviewPendingMessage,
      canCreateTask: availableModels.length > 0,
      agentAvailabilityDiagnostics,
      createTask,
      createTaskAndSend,
      selectTask,
      showTokens,
      renameTask: chatTasks.rename,
      duplicateTask: chatTasks.duplicate,
      selectTaskModel: chatTasks.selectModel,
      removeTask,
      sendMessage: chatTasks.sendMessage,
      pendingMessages: chatTasks.pendingMessages,
      draft: chatTasks.draft,
      updateDraft: chatTasks.updateDraft,
      agentRun: chatTasks.agentRun,
      recordPrompt: chatTasks.recordPrompt,
      recordAssistantMessage: chatTasks.recordAssistantMessage,
      updateAgentActivity: chatTasks.updateAgentActivity,
      updateTimingActivity: chatTasks.updateTimingActivity,
      reset,
    }),
    [
      open,
      view,
      chatTasks,
      availableModels.length,
      agentAvailabilityDiagnostics,
      createTask,
      createTaskAndSend,
      selectTask,
      showTokens,
      removeTask,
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
