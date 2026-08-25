import { oc } from '@orpc/contract'
import { z } from 'zod'

export const AgentModelSummarySchema = z
  .object({
    id: z.string().min(1),
    displayName: z.string().min(1),
  })
  .strict()

export type AgentModelSummary = z.infer<typeof AgentModelSummarySchema>

const OpaqueContinuationReferenceSchema = z.string().trim().min(1).max(512)

export const AssistantTextPartSchema = z
  .object({
    kind: z.literal('text'),
    phase: z.enum(['commentary', 'final', 'unknown']),
    text: z.string().refine((value) => value.trim().length > 0),
  })
  .strict()

export const CompleteConversationTurnInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1).max(512),
    selectedModel: z.string().trim().min(1).max(128),
    continuationReference: OpaqueContinuationReferenceSchema.nullable(),
    text: z.string().trim().min(1).max(1_000_000),
  })
  .strict()

export const CompleteConversationTurnResultSchema = z.discriminatedUnion(
  'kind',
  [
    z
      .object({
        kind: z.literal('completed'),
        continuationReference: OpaqueContinuationReferenceSchema,
        parts: z.array(AssistantTextPartSchema).min(1),
      })
      .strict(),
    z
      .object({
        kind: z.enum(['failed', 'interrupted']),
        continuationReference: OpaqueContinuationReferenceSchema.nullable(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('unavailable'),
        continuationReference: OpaqueContinuationReferenceSchema.nullable(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('continuation-unavailable'),
        continuationReference: OpaqueContinuationReferenceSchema,
      })
      .strict(),
  ],
)

export type CompleteConversationTurnInput = z.infer<
  typeof CompleteConversationTurnInputSchema
>
export type CompleteConversationTurnResult = z.infer<
  typeof CompleteConversationTurnResultSchema
>

export const DeleteConversationSessionInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1).max(512),
    selectedModel: z.string().trim().min(1).max(128),
    continuationReference: OpaqueContinuationReferenceSchema,
  })
  .strict()

export const DeleteConversationSessionResultSchema = z
  .object({
    kind: z.enum(['deleted', 'unsupported', 'temporarily-unavailable']),
  })
  .strict()

export type DeleteConversationSessionInput = z.infer<
  typeof DeleteConversationSessionInputSchema
>
export type DeleteConversationSessionResult = z.infer<
  typeof DeleteConversationSessionResultSchema
>

export const aiContract = {
  listModels: oc.output(z.array(AgentModelSummarySchema)),
  completeConversationTurn: oc
    .input(CompleteConversationTurnInputSchema)
    .output(CompleteConversationTurnResultSchema),
  deleteConversationSession: oc
    .input(DeleteConversationSessionInputSchema)
    .output(DeleteConversationSessionResultSchema),
}
