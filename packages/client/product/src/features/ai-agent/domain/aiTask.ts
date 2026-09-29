import type { AgentModelSummary } from '@repo/api-contracts';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

export interface AiChatAgentActivity {
  readonly kind: 'agent-progress';
  readonly agents: readonly Readonly<{
    id: string;
    label: string;
    status: 'working' | 'done' | 'stopped';
    readonly detail?: string;
  }>[];
}

export interface AiChatTimingActivity {
  readonly kind: 'run-timing';
  readonly status: 'working' | 'completed' | 'stopped';
  readonly elapsedSeconds: number;
}

export type AiChatActivity = AiChatAgentActivity | AiChatTimingActivity;

export interface AiChatMessage {
  readonly id: string;
  readonly turnId: string;
  readonly turnCompleted?: boolean;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly phase?: 'commentary' | 'final' | 'unknown';
  readonly createdAt?: number;
  readonly attachments?: ReadonlyArray<AiAttachmentRef>;
  readonly activity?: AiChatActivity;
}

export interface AiConversationNotice {
  readonly id: string;
  readonly afterMessageId: string;
  readonly kind: 'pending' | 'failed' | 'interrupted' | 'unknown';
  readonly message: string;
}

export interface AiTask {
  readonly id: string;
  readonly title: string;
  readonly messages: ReadonlyArray<AiChatMessage>;
  readonly selectedModel: string;
  readonly conversationNotices?: ReadonlyArray<AiConversationNotice>;
  readonly conversationCanSubmit?: boolean;
}

export function createAiTask(input: {
  readonly id: string;
  readonly availableModels: readonly AgentModelSummary[];
}): AiTask | null {
  const selectedModel = defaultAiTaskModelId(input.availableModels);
  if (selectedModel === undefined) return null;
  return {
    id: input.id,
    title: 'Untitled task',
    messages: [],
    selectedModel,
  };
}

export function defaultAiTaskModelId(
  availableModels: readonly AgentModelSummary[],
): string | undefined {
  return availableModels.find((model) => model.availability === 'available')
    ?.id;
}

export function selectAiTaskModel(
  task: AiTask,
  model: string,
  availableModels: readonly AgentModelSummary[],
): AiTask {
  if (
    !availableAiTaskModels(task, availableModels).some(
      (available) => available.id === model,
    )
  )
    return task;
  return { ...task, selectedModel: model };
}

/** A saved provider thread can change models, but cannot move to another provider. */
export function availableAiTaskModels(
  task: AiTask,
  models: readonly AgentModelSummary[],
): readonly AgentModelSummary[] {
  const available = models.filter(
    (model) => model.availability === 'available',
  );
  if (task.messages.length === 0) return available;
  const family = models.find(
    (model) => model.id === task.selectedModel,
  )?.continuationFamily;
  return family === undefined
    ? available.filter((model) => model.id === task.selectedModel)
    : available.filter((model) => model.continuationFamily === family);
}
