import type {
  CompleteConversationTurnInput as RuntimeTurnInput,
  CompleteConversationTurnResult,
  AgentRunEvent,
  DeleteConversationSessionInput,
  DeleteConversationSessionResult,
  SendConversationMessageInput,
  SendConversationMessageResult,
  StopAgentNodeInput,
} from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';

export interface CompleteConversationTurnInput extends RuntimeTurnInput {
  readonly signal?: AbortSignal;
  readonly onAgentRunEvent?: (event: AgentRunEvent) => void;
  readonly onSpecializedWorkScopeOpened?: (
    event: SpecializedWorkScopeOpenedEvent,
  ) => void;
}

/** Provider-neutral boundary; integrations interpret only the opaque reference. */
export interface ConversationRuntime {
  completeTurn(
    input: CompleteConversationTurnInput,
  ): Promise<CompleteConversationTurnResult>;
  sendMessage?(
    input: SendConversationMessageInput,
  ): Promise<SendConversationMessageResult>;
  deleteSession?(
    input: DeleteConversationSessionInput,
  ): Promise<DeleteConversationSessionResult>;
  stopNode?(input: StopAgentNodeInput): Promise<boolean>;
}
