import type { AiExecutionService } from '@/features/ai-agent/aiExecutionService';
import { createApiConversationRuntime } from './ApiConversationRuntime';
import type { ConversationRuntime } from './ConversationRuntime';

export function createRoutedConversationRuntime(
  service: AiExecutionService,
): ConversationRuntime {
  return {
    ...createApiConversationRuntime(
      (input, options) => service.completeTurn(input, options?.signal),
      (input) => service.deleteSession(input),
      (input) => service.sendMessage(input),
    ),
    stopNode: (input) => service.stopNode(input),
  };
}
