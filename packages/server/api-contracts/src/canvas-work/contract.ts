import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';

/** One foreground canvas invocation never outlives the existing Frontier Draft budget. */
export const CANVAS_WORK_TIMEOUT_MS = 15 * 60_000;

const CanvasWorkInvocationIdSchema = z.string().trim().min(1).max(512);
export const CanvasWorkCapabilitySchema = z.string().trim().min(32).max(512);

export const CanvasWorkTargetScopeSchema = z
  .object({
    conversationId: z.string().trim().min(1).max(512),
    workspaceId: z.string().trim().min(1).max(512),
    canvasTargetId: z.string().trim().min(1).max(512),
    rootRunId: z.string().trim().min(1).max(512),
  })
  .strict();

/**
 * One semantic request from a provider-native foreground child.
 *
 * Ownership is intentionally absent. The server binds the capability to its Conversation,
 * workspace and canvas target before the child receives it; accepting any of those identities here
 * would let an untrusted child retarget the capability it was given.
 */
export const CanvasWorkInvocationRequestSchema = z
  .object({
    invocationId: CanvasWorkInvocationIdSchema,
    kind: z.literal('canvas-generation'),
    prompt: z.string().trim().min(1).max(1_000_000),
  })
  .strict();

/** Server-to-client dispatch after the capability's trusted model binding is applied. */
export const CanvasWorkExecutionRequestSchema =
  CanvasWorkInvocationRequestSchema.extend({
    model: z.string().trim().min(1).max(128),
    scope: CanvasWorkTargetScopeSchema,
  }).strict();

export const CanvasWorkForcedTerminalSchema = z.enum([
  'failed',
  'cancelled',
  'timed-out',
  'disconnected',
]);

/** Trusted executor stream; helper credentials never authorize this surface. */
export const CanvasWorkExecutorEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('execute'),
    request: CanvasWorkExecutionRequestSchema,
  }).strict(),
  z.object({
    kind: z.literal('terminate'),
    invocationId: CanvasWorkInvocationIdSchema,
    terminal: CanvasWorkForcedTerminalSchema,
  }).strict(),
]);

const CanvasWorkTerminalEnvelopeSchema = z.object({
  invocationId: CanvasWorkInvocationIdSchema,
});

export const CanvasWorkTerminalResultSchema = z.discriminatedUnion('kind', [
  CanvasWorkTerminalEnvelopeSchema.extend({
    kind: z.literal('candidate-ready'),
    candidate: z
      .object({
        runId: z.string().trim().min(1),
        candidateId: z.string().trim().min(1),
        revision: z.number().int().nonnegative(),
        revisionDigest: z.string().trim().min(1),
      })
      .strict(),
  }).strict(),
  CanvasWorkTerminalEnvelopeSchema.extend({
    kind: z.literal('failed'),
  }).strict(),
  CanvasWorkTerminalEnvelopeSchema.extend({
    kind: z.literal('cancelled'),
  }).strict(),
  CanvasWorkTerminalEnvelopeSchema.extend({
    kind: z.literal('timed-out'),
  }).strict(),
  CanvasWorkTerminalEnvelopeSchema.extend({
    kind: z.literal('disconnected'),
  }).strict(),
  CanvasWorkTerminalEnvelopeSchema.extend({
    kind: z.literal('refused'),
    reason: z.literal('active-conflict'),
  }).strict(),
]);

export const CanvasWorkScopeOpenedEventSchema = z
  .object({
    kind: z.literal('canvas-work.scope-opened'),
    capability: CanvasWorkCapabilitySchema,
    scope: CanvasWorkTargetScopeSchema,
  })
  .strict();

const CanvasWorkCapabilityInputSchema = z
  .object({ capability: CanvasWorkCapabilitySchema })
  .strict();

export const canvasWorkContract = {
  invoke: oc
    .input(
      CanvasWorkCapabilityInputSchema.extend({
        request: CanvasWorkInvocationRequestSchema,
      }).strict(),
    )
    .output(CanvasWorkTerminalResultSchema),
  observe: oc
    .input(CanvasWorkCapabilityInputSchema)
    .output(eventIterator(CanvasWorkExecutorEventSchema)),
  settle: oc
    .input(
      CanvasWorkCapabilityInputSchema.extend({
        result: CanvasWorkTerminalResultSchema,
      }).strict(),
    )
    .output(z.boolean()),
};

export type CanvasWorkInvocationRequest = z.infer<
  typeof CanvasWorkInvocationRequestSchema
>;
export type CanvasWorkExecutionRequest = z.infer<
  typeof CanvasWorkExecutionRequestSchema
>;
export type CanvasWorkExecutorEvent = z.infer<
  typeof CanvasWorkExecutorEventSchema
>;
export type CanvasWorkForcedTerminal = z.infer<
  typeof CanvasWorkForcedTerminalSchema
>;
export type CanvasWorkTargetScope = z.infer<typeof CanvasWorkTargetScopeSchema>;
export type CanvasWorkScopeOpenedEvent = z.infer<
  typeof CanvasWorkScopeOpenedEventSchema
>;
export type CanvasWorkTerminalResult = z.infer<
  typeof CanvasWorkTerminalResultSchema
>;
