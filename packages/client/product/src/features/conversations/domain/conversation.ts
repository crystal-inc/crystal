import { z } from 'zod';

export const CONVERSATION_RECORD_VERSION = 1 as const;

const identifierSchema = z
  .string()
  .min(1)
  .refine((value) => value === value.trim());
const visibleTextSchema = z.string().refine((value) => value.trim().length > 0);
const timestampSchema = z.number().finite().nonnegative();

const userMessageSchema = z
  .object({
    kind: z.literal('user-message'),
    id: identifierSchema,
    createdAt: timestampSchema,
    text: visibleTextSchema,
  })
  .strict();

const assistantTextPartSchema = z
  .object({
    kind: z.literal('text'),
    phase: z.enum(['commentary', 'final', 'unknown']),
    text: visibleTextSchema,
  })
  .strict();

const assistantMessageSchema = z
  .object({
    kind: z.literal('assistant-message'),
    id: identifierSchema,
    createdAt: timestampSchema,
    parts: z.array(assistantTextPartSchema),
  })
  .strict();

const conversationEntrySchema = z.discriminatedUnion('kind', [
  userMessageSchema,
  assistantMessageSchema,
]);

const conversationTurnSchema = z
  .object({
    id: identifierSchema,
    status: z.enum([
      'pending',
      'completed',
      'failed',
      'interrupted',
      'unknown',
    ]),
    createdAt: timestampSchema,
    entries: z.array(conversationEntrySchema),
    error: visibleTextSchema.optional(),
  })
  .strict();

export const conversationSchema = z
  .object({
    version: z.literal(CONVERSATION_RECORD_VERSION),
    id: identifierSchema,
    workspaceId: identifierSchema,
    title: visibleTextSchema,
    selectedModel: identifierSchema,
    createdAt: timestampSchema,
    lastActivityAt: timestampSchema,
    lifecycle: z.enum(['active', 'unavailable']),
    continuationReference: visibleTextSchema.nullable(),
    turns: z.array(conversationTurnSchema),
  })
  .strict();

export type Conversation = z.infer<typeof conversationSchema>;
export type ConversationTurn = z.infer<typeof conversationTurnSchema>;
export type ConversationEntry = z.infer<typeof conversationEntrySchema>;

export function decodeConversation(value: unknown): Conversation {
  const decoded = conversationSchema.safeParse(value);
  if (!decoded.success) {
    throw new Error('Stored conversation record is malformed', {
      cause: decoded.error,
    });
  }
  return decoded.data;
}

export function cloneConversation(conversation: Conversation): Conversation {
  return structuredClone(conversation);
}

export function conversationHasNonterminalTurn(
  conversation: Conversation,
): boolean {
  return conversation.turns.some(
    (turn) => turn.status === 'pending' || turn.status === 'unknown',
  );
}

export function canSubmitConversationTurn(
  conversation: Conversation,
): boolean {
  return (
    conversation.lifecycle === 'active' &&
    conversation.continuationReference !== null &&
    !conversationHasNonterminalTurn(conversation)
  );
}

export function compareConversationActivity(
  left: Conversation,
  right: Conversation,
): number {
  return (
    right.lastActivityAt - left.lastActivityAt ||
    right.createdAt - left.createdAt ||
    left.id.localeCompare(right.id)
  );
}
