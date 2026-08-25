import type {
  CompleteConversationTurnInput as RuntimeTurnInput,
  CompleteConversationTurnResult,
  DeleteConversationSessionInput,
  DeleteConversationSessionResult,
} from '@repo/api-contracts';

export interface CompleteConversationTurnInput extends RuntimeTurnInput {
  readonly signal?: AbortSignal;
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
