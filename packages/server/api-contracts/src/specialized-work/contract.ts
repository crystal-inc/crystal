import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { CANVAS_WORK_MAX_RESULT_BYTES } from './transport.js';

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

/** Persistence and artifact references do not establish coverage of the user's brief.
 * A null missingRequirements means coverage was not supplied, never "nothing missing".
 */
export const CanvasWorkReportSchema = z
  .object({
    completion: z.enum(['unverified', 'partial']),
    stopReason: z.string().min(1).max(128).optional(),
    referencesTruncated: z.literal(true).optional(),
    requirementCoverage: z.literal('unavailable'),
    missingRequirements: z.null(),
    visualVerification: z.literal('unavailable'),
    resultIds: z.array(z.string().min(1)).max(10_000),
    diagnosticIds: z.array(z.string().min(1)).max(10_000),
    humanReviewRequirementIds: z.array(z.string().min(1)).max(10_000),
  })
  .strict();

export type CanvasWorkReport = z.infer<typeof CanvasWorkReportSchema>;

/** Keep proofs intact; bound optional reference lists before crossing the wire. */
export function boundCanvasWorkReport(
  report: CanvasWorkReport,
): CanvasWorkReport {
  let remaining = CANVAS_WORK_MAX_RESULT_BYTES / 2;
  let truncated = report.referencesTruncated === true;
  const bound = (ids: readonly string[]) =>
    ids.filter((id) => {
      const bytes = new TextEncoder().encode(JSON.stringify(id)).byteLength + 1;
      if (bytes > remaining) {
        truncated = true;
        return false;
      }
      remaining -= bytes;
      return true;
    });
  const resultIds = bound(report.resultIds);
  const diagnosticIds = bound(report.diagnosticIds);
  const humanReviewRequirementIds = bound(report.humanReviewRequirementIds);
  return {
    ...report,
    resultIds,
    diagnosticIds,
    humanReviewRequirementIds,
    ...(truncated ? { referencesTruncated: true as const } : {}),
  };
}

/** Failure evidence remains separate from persistence or completion claims. */
const CanvasWorkFailureSchema = z
  .object({
    // Admission can fail before a durable run exists. Do not invent a run ID.
    runId: z.string().min(1).nullable(),
    code: z.string().min(1).max(128),
    canonicalChange: z.enum(['none', 'unknown']),
    report: CanvasWorkReportSchema,
  })
  .strict();
export type CanvasWorkFailure = z.infer<typeof CanvasWorkFailureSchema>;

const CanvasWorkResultFields = {
  runId: z.string().min(1),
  report: CanvasWorkReportSchema,
};

export const SpecializedWorkTerminalResultSchema = z
  .discriminatedUnion('kind', [
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('committed'),
      ...CanvasWorkResultFields,
      transactionId: z.string().min(1).optional(),
      committedRevision: z.string().min(1).optional(),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('applied'),
      ...CanvasWorkResultFields,
      rootIds: z.array(z.string().min(1)),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('preview-ready'),
      ...CanvasWorkResultFields,
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('partial-valid'),
      ...CanvasWorkResultFields,
      report: CanvasWorkReportSchema.extend({
        completion: z.literal('partial'),
      }),
    }).strict(),
    // Compatibility only: this legacy terminal supplies no application or completion proof.
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('completed'),
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('failed'),
      failure: CanvasWorkFailureSchema.optional(),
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
  ])
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify({ json: value })).byteLength <=
      CANVAS_WORK_MAX_RESULT_BYTES,
    'Canvas work result exceeds the transport byte limit',
  );

/** An observation deadline is not an execution terminal. Retry the identical invocation. */
export const SpecializedWorkInvocationResultSchema = z.union([
  SpecializedWorkTerminalResultSchema,
  z
    .object({
      kind: z.literal('pending'),
      invocationId: SpecializedWorkInvocationIdSchema,
      retryAfterMs: z.number().int().min(0).max(5_000),
    })
    .strict(),
]);
export type SpecializedWorkInvocationResult = z.infer<
  typeof SpecializedWorkInvocationResultSchema
>;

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
    .output(SpecializedWorkInvocationResultSchema),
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
export type SpecializedWorkScopeOpenedEvent = z.infer<
  typeof SpecializedWorkScopeOpenedEventSchema
>;
export type SpecializedWorkTerminalResult = z.infer<
  typeof SpecializedWorkTerminalResultSchema
>;
