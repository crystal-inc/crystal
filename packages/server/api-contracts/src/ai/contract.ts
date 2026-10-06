import { DeviceAgentAdapterIdSchema } from '../local-ai/providers/identity';
import { eventIterator, oc } from '@orpc/contract'
import { z } from 'zod'
import { AiAvailabilityDiagnosticCodeSchema, AiExecutionLocationSchema, AiOfferingIdSchema } from '../local-ai/offering'
import { SpecializedWorkScopeOpenedEventSchema } from '../specialized-work/contract'

export const AgentModelSummarySchema = z
  .object({
    id: AiOfferingIdSchema,
    executionLocation: AiExecutionLocationSchema,
    availability: z.enum(['available', 'unavailable']),
    unavailableReason: AiAvailabilityDiagnosticCodeSchema.optional(),
    displayName: z.string().min(1),
    continuationFamily: z.string().min(1).optional(),
    deviceModel: z.object({
      adapterId: DeviceAgentAdapterIdSchema,
      runtimeModelId: z.string().min(1).max(128),
      capabilities: z.object({ streaming: z.boolean(), tools: z.boolean(), structuredOutput: z.boolean(), vision: z.boolean() }).strict(),
    }).strict().optional(),
  })
  .strict()

export type AgentModelSummary = z.infer<typeof AgentModelSummarySchema>

export const AgentAvailabilityDiagnosticSchema = z
  .object({
    code: AiAvailabilityDiagnosticCodeSchema,
    offeringId: AiOfferingIdSchema.optional(),
    message: z.string().min(1),
  })
  .strict()

export const AgentModelDiscoverySchema = z
  .object({
    models: z.array(AgentModelSummarySchema).readonly(),
    diagnostics: z.array(AgentAvailabilityDiagnosticSchema).readonly(),
  })
  .strict()

export type AgentAvailabilityDiagnostic = z.infer<
  typeof AgentAvailabilityDiagnosticSchema
>
export type AgentModelDiscovery = z.infer<typeof AgentModelDiscoverySchema>

const CrystalIdentitySchema = z.string().min(1)

export const AgentNodeStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'interrupted',
  'closed',
  'needs-attention',
])

export const AgentNodeSchema = z
  .object({
    id: CrystalIdentitySchema,
    parentId: CrystalIdentitySchema.nullable(),
    label: z.string().min(1),
    status: AgentNodeStatusSchema,
    workKind: z.literal('canvas').optional(),
    capabilities: z
      .object({
        directInput: z.boolean(),
        targetedStop: z.boolean(),
      })
      .strict(),
  })
  .strict()

const AgentMessageItemSchema = z
  .object({
    kind: z.literal('message'),
    id: CrystalIdentitySchema,
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })
  .strict()

const AgentDelegationItemSchema = z
  .object({
    kind: z.literal('delegation'),
    id: CrystalIdentitySchema,
    childNodeIds: z.array(CrystalIdentitySchema).min(1).readonly(),
    label: z.string().min(1),
    status: z.enum(['in-progress', 'completed', 'failed']),
  })
  .strict()

const AgentActivityItemSchema = z
  .object({
    kind: z.literal('activity'),
    id: CrystalIdentitySchema,
    label: z.string().min(1),
    status: z.enum(['in-progress', 'completed', 'failed']),
    rootProgress: z.literal(true).optional(),
  })
  .strict()

export const AgentTranscriptItemSchema = z.discriminatedUnion('kind', [
  AgentMessageItemSchema,
  AgentDelegationItemSchema,
  AgentActivityItemSchema,
])

/**
 * Why a conversation turn did not complete: a closed, non-sensitive vocabulary.
 * It names the CAUSE a user can act on and never carries provider text, so the
 * client owns the words it is shown with.
 *
 * - `model-timeout` — the conversation model ran out of time.
 * - `model-failed` — the conversation model failed or returned unusable data.
 * - `model-unavailable` — the model, its provider or its runtime cannot run now.
 * - `provider-not-authenticated` — the model's provider is not signed in.
 * - `cancellation-unconfirmed` — a stop was requested but not confirmed.
 * - `design-run-failed` — the design run ended without a design.
 * - `design-run-blocked` — the design run was blocked before it could apply.
 * - `design-run-needs-context` — the design run needs more direction.
 * - `design-run-conflict` — the design run met a conflicting canvas change.
 * - `design-run-refused` — another canvas operation was already active.
 * - `design-run-unconfirmed` — the design run's result could not be confirmed.
 * - `internal` — anything else; details stay in server logs.
 */
export const ConversationTurnFailureCodeSchema = z.enum([
  'model-timeout',
  'model-failed',
  'model-unavailable',
  'provider-not-authenticated',
  'cancellation-unconfirmed',
  'design-run-failed',
  'design-run-blocked',
  'design-run-needs-context',
  'design-run-conflict',
  'design-run-refused',
  'design-run-unconfirmed',
  'internal',
])
export type ConversationTurnFailureCode = z.infer<
  typeof ConversationTurnFailureCodeSchema
>

export const AgentRunEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('run.opened'),
    runId: CrystalIdentitySchema,
    rootNodeId: CrystalIdentitySchema,
  }).strict(),
  z.object({
    kind: z.literal('agent.discovered'),
    runId: CrystalIdentitySchema,
    node: AgentNodeSchema,
  }).strict(),
  z.object({
    kind: z.literal('node.status.changed'),
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
    status: AgentNodeStatusSchema,
  }).strict(),
  z.object({
    kind: z.literal('transcript.upserted'),
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
    turnId: CrystalIdentitySchema,
    phase: z.enum(['optimistic', 'final']),
    item: AgentTranscriptItemSchema,
  }).strict(),
  z.object({
    kind: z.literal('turn.terminal'),
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
    turnId: CrystalIdentitySchema,
    outcome: z.enum(['completed', 'failed', 'interrupted']),
  }).strict(),
  z.object({
    kind: z.literal('run.terminal'),
    runId: CrystalIdentitySchema,
    outcome: z.enum(['completed', 'failed', 'interrupted']),
    /** Why a `failed` run failed, when the provider knows. */
    failureCode: ConversationTurnFailureCodeSchema.optional(),
  }).strict(),
  z.object({
    kind: z.literal('diagnostic'),
    runId: CrystalIdentitySchema,
    level: z.enum(['info', 'warning', 'error']),
    code: z.string().min(1),
    message: z.string().min(1),
  }).strict(),
])

export type AgentNodeStatus = z.infer<typeof AgentNodeStatusSchema>
export type AgentNode = z.infer<typeof AgentNodeSchema>
export type AgentTranscriptItem = z.infer<typeof AgentTranscriptItemSchema>
export type AgentRunEvent = z.infer<typeof AgentRunEventSchema>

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
    conversationId: CrystalIdentitySchema,
    conversationTitle: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1).max(512),
    canvasTargetId: CrystalIdentitySchema,
    documentId: CrystalIdentitySchema.optional(),
    turnId: CrystalIdentitySchema,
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
        failureCode: ConversationTurnFailureCodeSchema.optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('unavailable'),
        continuationReference: OpaqueContinuationReferenceSchema.nullable(),
        failureCode: ConversationTurnFailureCodeSchema.optional(),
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

export const ConversationTurnEventSchema = z.union([
  AgentRunEventSchema,
  SpecializedWorkScopeOpenedEventSchema,
  CompleteConversationTurnResultSchema,
])

export type ConversationTurnEvent = z.infer<
  typeof ConversationTurnEventSchema
>

export const StopAgentNodeInputSchema = z
  .object({
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
  })
  .strict()

export type StopAgentNodeInput = z.infer<typeof StopAgentNodeInputSchema>

export const SendConversationMessageInputSchema = z
  .object({
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
    clientMessageId: CrystalIdentitySchema,
    text: z.string().trim().min(1).max(1_000_000),
  })
  .strict()

export const SendConversationMessageResultSchema = z
  .object({
    kind: z.enum(['accepted', 'not-active', 'unsupported', 'uncertain']),
  })
  .strict()

export type SendConversationMessageInput = z.infer<
  typeof SendConversationMessageInputSchema
>
export type SendConversationMessageResult = z.infer<
  typeof SendConversationMessageResultSchema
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
  listModels: oc.output(AgentModelDiscoverySchema),
  completeConversationTurn: oc
    .input(CompleteConversationTurnInputSchema)
    .output(eventIterator(ConversationTurnEventSchema)),
  stopNode: oc.input(StopAgentNodeInputSchema).output(z.boolean()),
  sendMessage: oc
    .input(SendConversationMessageInputSchema)
    .output(SendConversationMessageResultSchema),
  deleteConversationSession: oc
    .input(DeleteConversationSessionInputSchema)
    .output(DeleteConversationSessionResultSchema),
}
