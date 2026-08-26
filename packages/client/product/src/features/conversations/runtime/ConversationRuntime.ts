import type {
  CompleteConversationTurnInput as RuntimeTurnInput,
  CompleteConversationTurnResult,
  AgentRunEvent,
  DeleteConversationSessionInput,
  DeleteConversationSessionResult,
} from '@repo/api-contracts';
import type { CanvasWorkScopeOpenedEvent } from '@repo/api-contracts/canvas-work';

export interface CompleteConversationTurnInput extends RuntimeTurnInput {
  readonly signal?: AbortSignal;
  readonly onAgentRunEvent?: (event: AgentRunEvent) => void;
  readonly onCanvasWorkScopeOpened?: (
    event: CanvasWorkScopeOpenedEvent,
  ) => void;
}

/** Provider-neutral boundary; integrations interpret only the opaque reference. */
export interface ConversationRuntime {
  completeTurn(
    input: CompleteConversationTurnInput,
  ): Promise<CompleteConversationTurnResult>;
  deleteSession?(
    input: DeleteConversationSessionInput,
  ): Promise<DeleteConversationSessionResult>;
}
