import { DeviceAgentAdapterIdSchema } from '../local-ai/providers/identity';
import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import {
  AiAvailabilityDiagnosticCodeSchema,
  AiExecutionLocationSchema,
  AiOfferingIdSchema,
} from '../local-ai/offering';
import { SpecializedWorkScopeOpenedEventSchema } from '../specialized-work/contract';

export const AgentModelSummarySchema = z
  .object({
    id: AiOfferingIdSchema,
    executionLocation: AiExecutionLocationSchema,
    availability: z.enum(['available', 'unavailable']),
    unavailableReason: AiAvailabilityDiagnosticCodeSchema.optional(),
    displayName: z.string().min(1),
    continuationFamily: z.string().min(1).optional(),
    deviceModel: z
      .object({
        adapterId: DeviceAgentAdapterIdSchema,
        runtimeModelId: z.string().min(1).max(128),
        capabilities: z
          .object({
            streaming: z.boolean(),
            tools: z.boolean(),
            structuredOutput: z.boolean(),
            vision: z.boolean(),
          })
          .strict(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AgentModelSummary = z.infer<typeof AgentModelSummarySchema>;

export const AgentAvailabilityDiagnosticSchema = z
  .object({
    code: AiAvailabilityDiagnosticCodeSchema,
    offeringId: AiOfferingIdSchema.optional(),
    message: z.string().min(1),
  })
  .strict();

export const AgentModelDiscoverySchema = z
  .object({
    models: z.array(AgentModelSummarySchema).readonly(),
    diagnostics: z.array(AgentAvailabilityDiagnosticSchema).readonly(),
  })
  .strict();

export type AgentAvailabilityDiagnostic = z.infer<
  typeof AgentAvailabilityDiagnosticSchema
>;
export type AgentModelDiscovery = z.infer<typeof AgentModelDiscoverySchema>;

const CrystalIdentitySchema = z.string().min(1);

export const AgentNodeStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'interrupted',
  'closed',
  'needs-attention',
]);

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
  .strict();

const AgentMessageItemSchema = z
  .object({
    kind: z.literal('message'),
    id: CrystalIdentitySchema,
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })
  .strict();

const AgentDelegationItemSchema = z
  .object({
    kind: z.literal('delegation'),
    id: CrystalIdentitySchema,
    childNodeIds: z.array(CrystalIdentitySchema).min(1).readonly(),
    label: z.string().min(1),
    status: z.enum(['in-progress', 'completed', 'failed']),
  })
  .strict();

const AgentActivityItemSchema = z
  .object({
    kind: z.literal('activity'),
    id: CrystalIdentitySchema,
    label: z.string().min(1),
    status: z.enum(['in-progress', 'completed', 'failed']),
    rootProgress: z.literal(true).optional(),
  })
  .strict();

export const AgentTranscriptItemSchema = z.discriminatedUnion('kind', [
  AgentMessageItemSchema,
  AgentDelegationItemSchema,
  AgentActivityItemSchema,
]);

export const AgentRunEventSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('run.opened'),
      runId: CrystalIdentitySchema,
      rootNodeId: CrystalIdentitySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('agent.discovered'),
      runId: CrystalIdentitySchema,
      node: AgentNodeSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('node.status.changed'),
      runId: CrystalIdentitySchema,
      nodeId: CrystalIdentitySchema,
      status: AgentNodeStatusSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('transcript.upserted'),
      runId: CrystalIdentitySchema,
      nodeId: CrystalIdentitySchema,
      turnId: CrystalIdentitySchema,
      phase: z.enum(['optimistic', 'final']),
      item: AgentTranscriptItemSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('turn.terminal'),
      runId: CrystalIdentitySchema,
      nodeId: CrystalIdentitySchema,
      turnId: CrystalIdentitySchema,
      outcome: z.enum(['completed', 'failed', 'interrupted']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('run.terminal'),
      runId: CrystalIdentitySchema,
      outcome: z.enum(['completed', 'failed', 'interrupted']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('diagnostic'),
      runId: CrystalIdentitySchema,
      level: z.enum(['info', 'warning', 'error']),
      code: z.string().min(1),
      message: z.string().min(1),
    })
    .strict(),
]);

export type AgentNodeStatus = z.infer<typeof AgentNodeStatusSchema>;
export type AgentNode = z.infer<typeof AgentNodeSchema>;
export type AgentTranscriptItem = z.infer<typeof AgentTranscriptItemSchema>;
export type AgentRunEvent = z.infer<typeof AgentRunEventSchema>;

const OpaqueContinuationReferenceSchema = z.string().trim().min(1).max(512);

export const AssistantTextPartSchema = z
  .object({
    kind: z.literal('text'),
    phase: z.enum(['commentary', 'final', 'unknown']),
    text: z.string().refine((value) => value.trim().length > 0),
  })
  .strict();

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
  .strict();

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
);

export type CompleteConversationTurnInput = z.infer<
  typeof CompleteConversationTurnInputSchema
>;
export type CompleteConversationTurnResult = z.infer<
  typeof CompleteConversationTurnResultSchema
>;

export const ConversationTurnEventSchema = z.union([
  AgentRunEventSchema,
  SpecializedWorkScopeOpenedEventSchema,
  CompleteConversationTurnResultSchema,
]);

export type ConversationTurnEvent = z.infer<typeof ConversationTurnEventSchema>;

export const StopAgentNodeInputSchema = z
  .object({
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
  })
  .strict();

export type StopAgentNodeInput = z.infer<typeof StopAgentNodeInputSchema>;

export const SendConversationMessageInputSchema = z
  .object({
    runId: CrystalIdentitySchema,
    nodeId: CrystalIdentitySchema,
    clientMessageId: CrystalIdentitySchema,
    text: z.string().trim().min(1).max(1_000_000),
  })
  .strict();

export const SendConversationMessageResultSchema = z
  .object({
    kind: z.enum(['accepted', 'not-active', 'unsupported', 'uncertain']),
  })
  .strict();

export type SendConversationMessageInput = z.infer<
  typeof SendConversationMessageInputSchema
>;
export type SendConversationMessageResult = z.infer<
  typeof SendConversationMessageResultSchema
>;

export const DeleteConversationSessionInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1).max(512),
    selectedModel: z.string().trim().min(1).max(128),
    continuationReference: OpaqueContinuationReferenceSchema,
  })
  .strict();

export const DeleteConversationSessionResultSchema = z
  .object({
    kind: z.enum(['deleted', 'unsupported', 'temporarily-unavailable']),
  })
  .strict();

export type DeleteConversationSessionInput = z.infer<
  typeof DeleteConversationSessionInputSchema
>;
export type DeleteConversationSessionResult = z.infer<
  typeof DeleteConversationSessionResultSchema
>;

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
};
