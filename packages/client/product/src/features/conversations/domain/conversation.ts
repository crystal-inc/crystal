import { z } from 'zod';

export const CONVERSATION_RECORD_VERSION = 1 as const;

const identifierSchema = z.string().trim().min(1);
const timestampSchema = z.number().finite().nonnegative();

const userMessageSchema = z
  .object({
    kind: z.literal('user-message'),
    id: identifierSchema,
    createdAt: timestampSchema,
    text: z.string().min(1),
  })
  .strict();

const assistantTextPartSchema = z
  .object({
    kind: z.literal('text'),
    phase: z.enum(['commentary', 'final', 'unknown']),
    text: z.string().min(1),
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
    status: z.enum(['pending', 'completed', 'failed', 'unknown']),
    createdAt: timestampSchema,
    entries: z.array(conversationEntrySchema),
    error: z.string().min(1).optional(),
  })
  .strict();

export const conversationSchema = z
  .object({
    version: z.literal(CONVERSATION_RECORD_VERSION),
    id: identifierSchema,
    workspaceId: identifierSchema,
    title: z.string().min(1),
    selectedModel: identifierSchema,
    createdAt: timestampSchema,
    lastActivityAt: timestampSchema,
    lifecycle: z.enum(['active', 'unavailable']),
    continuationReference: z.string().min(1).nullable(),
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
