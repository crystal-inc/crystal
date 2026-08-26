import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';

const SpecializedWorkInvocationIdSchema = z.string().trim().min(1).max(512);
export const SpecializedWorkInvocationCapabilitySchema = z
  .string()
  .trim()
  .min(32)
  .max(512)
  .brand<'SpecializedWorkInvocationCapability'>();
export const SpecializedWorkExecutorCapabilitySchema = z
  .string()
  .trim()
  .min(32)
  .max(512)
  .brand<'SpecializedWorkExecutorCapability'>();

const SpecializedWorkTargetSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('canvas'),
      canvasTargetId: z.string().trim().min(1).max(512),
    })
    .strict(),
]);

export const SpecializedWorkScopeSchema = z
  .object({
    conversationId: z.string().trim().min(1).max(512),
    workspaceId: z.string().trim().min(1).max(512),
    rootRunId: z.string().trim().min(1).max(512),
    target: SpecializedWorkTargetSchema,
  })
  .strict();

/**
 * One semantic request from a provider-native foreground child.
 *
 * Ownership is intentionally absent. The server binds the capability to its Conversation,
 * workspace and canvas target before the child receives it; accepting any of those identities here
 * would let an untrusted child retarget the capability it was given.
 */
const CanvasGenerationInvocationRequestSchema = z
  .object({
    invocationId: SpecializedWorkInvocationIdSchema,
    kind: z.literal('canvas-generation'),
    prompt: z.string().trim().min(1).max(1_000_000),
  })
  .strict();
export const SpecializedWorkInvocationRequestSchema = z.discriminatedUnion(
  'kind',
  [CanvasGenerationInvocationRequestSchema],
);

/** Server-to-client dispatch after the capability's trusted model binding is applied. */
export const SpecializedWorkExecutionRequestSchema = z.discriminatedUnion(
  'kind',
  [
    CanvasGenerationInvocationRequestSchema.extend({
      model: z.string().trim().min(1).max(128),
      scope: SpecializedWorkScopeSchema,
    }).strict(),
  ],
);

export const SpecializedWorkForcedTerminalSchema = z.enum([
  'failed',
  'cancelled',
  'timed-out',
  'disconnected',
]);

export const SpecializedWorkSettlementStatusSchema = z.enum([
  'accepted',
  'rejected',
  'pending',
  'unknown',
]);

/** Trusted executor stream; helper credentials never authorize this surface. */
export const SpecializedWorkExecutorEventSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('execute'),
      request: SpecializedWorkExecutionRequestSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('terminate'),
      invocationId: SpecializedWorkInvocationIdSchema,
      terminal: SpecializedWorkForcedTerminalSchema,
    })
    .strict(),
]);

const SpecializedWorkTerminalEnvelopeSchema = z.object({
  invocationId: SpecializedWorkInvocationIdSchema,
});

export const SpecializedWorkTerminalResultSchema = z.discriminatedUnion(
  'kind',
  [
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('candidate-ready'),
      candidate: z
        .object({
          runId: z.string().trim().min(1).max(512),
          candidateId: z.string().trim().min(1).max(512),
          revision: z.number().int().nonnegative(),
          revisionDigest: z.string().trim().min(1).max(512),
        })
        .strict(),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('failed'),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('cancelled'),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('timed-out'),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('disconnected'),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('refused'),
      reason: z.literal('active-conflict'),
    }).strict(),
  ],
);

export const SpecializedWorkScopeOpenedEventSchema = z
  .object({
    kind: z.literal('specialized-work.scope-opened'),
    capability: SpecializedWorkExecutorCapabilitySchema,
    scope: SpecializedWorkScopeSchema,
  })
  .strict();

const SpecializedWorkInvocationCapabilityInputSchema = z
  .object({ capability: SpecializedWorkInvocationCapabilitySchema })
  .strict();
const SpecializedWorkExecutorCapabilityInputSchema = z
  .object({ capability: SpecializedWorkExecutorCapabilitySchema })
  .strict();

export const specializedWorkContract = {
  invoke: oc
    .input(
      SpecializedWorkInvocationCapabilityInputSchema.extend({
        request: SpecializedWorkInvocationRequestSchema,
      }).strict(),
    )
    .output(SpecializedWorkTerminalResultSchema),
  observe: oc
    .input(SpecializedWorkExecutorCapabilityInputSchema)
    .output(eventIterator(SpecializedWorkExecutorEventSchema)),
  settle: oc
    .input(
      SpecializedWorkExecutorCapabilityInputSchema.extend({
        result: SpecializedWorkTerminalResultSchema,
      }).strict(),
    )
    .output(z.boolean()),
  acknowledge: oc
    .input(
      SpecializedWorkExecutorCapabilityInputSchema.extend({
        invocationId: SpecializedWorkInvocationIdSchema,
      }).strict(),
    )
    .output(z.boolean()),
  status: oc
    .input(
      SpecializedWorkExecutorCapabilityInputSchema.extend({
        invocationId: SpecializedWorkInvocationIdSchema,
      }).strict(),
    )
    .output(SpecializedWorkSettlementStatusSchema),
};

export type SpecializedWorkInvocationRequest = z.infer<
  typeof SpecializedWorkInvocationRequestSchema
>;
export type SpecializedWorkInvocationCapability = z.infer<
  typeof SpecializedWorkInvocationCapabilitySchema
>;
export type SpecializedWorkExecutorCapability = z.infer<
  typeof SpecializedWorkExecutorCapabilitySchema
>;
export type SpecializedWorkExecutionRequest = z.infer<
  typeof SpecializedWorkExecutionRequestSchema
>;
export type SpecializedWorkExecutorEvent = z.infer<
  typeof SpecializedWorkExecutorEventSchema
>;
export type SpecializedWorkForcedTerminal = z.infer<
  typeof SpecializedWorkForcedTerminalSchema
>;
export type SpecializedWorkScope = z.infer<typeof SpecializedWorkScopeSchema>;
export type SpecializedWorkSettlementStatus = z.infer<
  typeof SpecializedWorkSettlementStatusSchema
>;
export type SpecializedWorkScopeOpenedEvent = z.infer<
  typeof SpecializedWorkScopeOpenedEventSchema
>;
export type SpecializedWorkTerminalResult = z.infer<
  typeof SpecializedWorkTerminalResultSchema
>;
