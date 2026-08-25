import type { AgentModelSummary } from '@repo/api-contracts';

export interface AiChatMessage {
  readonly id: string;
  readonly turnId: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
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
  const selectedModel = input.availableModels[0]?.id;
  if (selectedModel === undefined) return null;
  return {
    id: input.id,
    title: 'Untitled task',
    messages: [],
    selectedModel,
  };
}

export function selectAiTaskModel(
  task: AiTask,
  model: string,
  availableModels: readonly AgentModelSummary[],
): AiTask {
  if (task.messages.length > 0) return task;
  if (!availableModels.some((available) => available.id === model)) return task;
  return { ...task, selectedModel: model };
}
