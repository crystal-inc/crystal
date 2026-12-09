import {
  DesignRunVerificationSchema,
  isDesignRunVerified,
  type DesignRunVerificationV1,
} from '../frontier-run/v2/verification';
import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { CANVAS_WORK_MAX_RESULT_BYTES } from './transport.js';
import { CHECKPOINT_OBSERVATION_LIMITS } from '../frontier-run/v2/checkpoint-observation';

export const SpecializedWorkInvocationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(512);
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
export const CanvasRootAuthoringRequestSchema =
  CanvasGenerationInvocationRequestSchema.extend({
    kind: z.literal('canvas-root-authoring'),
  });
export const SpecializedWorkInvocationRequestSchema = z.discriminatedUnion(
  'kind',
  [CanvasGenerationInvocationRequestSchema, CanvasRootAuthoringRequestSchema],
);

/** Server-to-client dispatch after the capability's trusted model binding is applied. */
export const SpecializedWorkExecutionRequestSchema = z.discriminatedUnion(
  'kind',
  [
    CanvasGenerationInvocationRequestSchema.extend({
      model: z.string().trim().min(1).max(128),
      scope: SpecializedWorkScopeSchema,
    }).strict(),
    CanvasRootAuthoringRequestSchema.extend({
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
const CanvasWorkReportFieldsSchema = z
  .object({
    completion: z.enum(['complete', 'unverified', 'partial']),
    stopReason: z.string().min(1).max(128).optional(),
    referencesTruncated: z.literal(true).optional(),
    requirementCoverage: z.enum(['measured', 'unavailable']),
    missingRequirements: z.array(z.string().min(1).max(80)).max(256).nullable(),
    visualVerification: z.enum([
      'inspected',
      'partially-inspected',
      'unavailable',
    ]),
    verification: DesignRunVerificationSchema.optional(),
    resultIds: z.array(z.string().min(1)).max(10_000),
    diagnosticIds: z.array(z.string().min(1)).max(10_000),
    humanReviewRequirementIds: z.array(z.string().min(1)).max(10_000),
  })
  .strict();

export const CanvasWorkReportSchema = CanvasWorkReportFieldsSchema.superRefine(
  (report, ctx) => {
    if (!report.verification) {
      if (
        report.completion === 'complete' ||
        report.requirementCoverage !== 'unavailable' ||
        report.missingRequirements !== null ||
        report.visualVerification !== 'unavailable'
      )
        ctx.addIssue({
          code: 'custom',
          message: 'Verification claims require measured evidence',
        });
      return;
    }
    const expected = canvasWorkVerificationReport(report.verification);
    if (
      (report.completion !== 'partial' &&
        report.completion !== expected.completion) ||
      report.requirementCoverage !== expected.requirementCoverage ||
      JSON.stringify(report.missingRequirements) !==
        JSON.stringify(expected.missingRequirements) ||
      report.visualVerification !== expected.visualVerification
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Report must match verification evidence',
      });
  },
);

export type CanvasWorkReport = z.infer<typeof CanvasWorkReportFieldsSchema>;

/** Both client delivery and durable server recovery project the same evidence. */
export function canvasWorkVerificationReport(
  verification: DesignRunVerificationV1,
): Pick<
  CanvasWorkReport,
  | 'completion'
  | 'requirementCoverage'
  | 'missingRequirements'
  | 'visualVerification'
  | 'verification'
> {
  const v = DesignRunVerificationSchema.parse(verification);
  return {
    completion:
      v.requirements.missing.length > 0 || v.requirements.measured === 0
        ? 'partial'
        : isDesignRunVerified(v)
          ? 'complete'
          : 'unverified',
    requirementCoverage: 'measured',
    missingRequirements:
      v.requirements.unverified > 0 ? null : v.requirements.missing,
    visualVerification:
      v.visual.inspected === 0
        ? 'unavailable'
        : v.visual.inspected === v.visual.required
          ? 'inspected'
          : 'partially-inspected',
    verification: v,
  };
}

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
    report: CanvasWorkReportSchema.refine(
      (report) => report.completion !== 'complete',
    ),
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
      kind: z.literal('preview-ready'),
      ...CanvasWorkResultFields,
    }).strict(),
    SpecializedWorkTerminalEnvelopeSchema.extend({
      kind: z.literal('partial-valid'),
      ...CanvasWorkResultFields,
      report: CanvasWorkReportSchema.refine(
        (report) => report.completion === 'partial',
      ),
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

export const RootAuthoringDecisionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('finish'),
      summary: z.string().trim().min(1).max(4096),
    })
    .strict(),
  z
    .object({
      kind: z.literal('tool_call'),
      toolCallId: z.string().min(1).max(512),
      name: z.enum([
        'read_scene',
        'inspect_design',
        'write_plan',
        'apply_design_patch',
        'validate_design',
      ]),
      arguments: z.unknown(),
    })
    .strict(),
]);

export const specializedWorkContract = {
  beginRootAuthoring: oc
    .input(
      SpecializedWorkInvocationCapabilityInputSchema.extend({
        request: CanvasRootAuthoringRequestSchema,
      }).strict(),
    )
    .output(
      z.discriminatedUnion('kind', [
        z
          .object({
            kind: z.literal('started'),
            invocationId: SpecializedWorkInvocationIdSchema,
          })
          .strict(),
        z
          .object({
            kind: z.literal('refused'),
            invocationId: SpecializedWorkInvocationIdSchema,
          })
          .strict(),
      ]),
    ),
  nextRootAuthoringTurn: oc
    .input(
      SpecializedWorkInvocationCapabilityInputSchema.extend({
        invocationId: SpecializedWorkInvocationIdSchema,
      }).strict(),
    )
    .output(
      z.discriminatedUnion('kind', [
        z
          .object({
            kind: z.literal('waiting'),
            retryAfterMs: z.number().int().min(0).max(5_000),
          })
          .strict(),
        z
          .object({
            kind: z.literal('terminal'),
            result: SpecializedWorkTerminalResultSchema,
          })
          .strict(),
        z
          .object({
            kind: z.literal('turn'),
            invocationId: SpecializedWorkInvocationIdSchema,
            runId: z.string().min(1).max(512),
            workUnitId: z.string().min(1).max(512),
            step: z.number().int().min(0).safe(),
            prompt: z.string().min(1).max(1_000_000),
            promptHash: z.string().min(1).max(128),
          })
          .strict(),
      ]),
    ),
  submitRootAuthoringDecision: oc
    .input(
      SpecializedWorkInvocationCapabilityInputSchema.extend({
        invocationId: SpecializedWorkInvocationIdSchema,
        workUnitId: z.string().min(1).max(512),
        step: z.number().int().min(0).safe(),
        promptHash: z.string().min(1).max(128),
        decision: RootAuthoringDecisionSchema,
      }).strict(),
    )
    .output(z.object({ kind: z.enum(['accepted', 'replayed']) }).strict()),
  rootAuthoringImage: oc
    .input(
      SpecializedWorkInvocationCapabilityInputSchema.extend({
        invocationId: SpecializedWorkInvocationIdSchema,
        workUnitId: z.string().min(1).max(512),
        step: z.number().int().min(0).safe(),
        promptHash: z.string().min(1).max(128),
      }).strict(),
    )
    .output(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('unavailable') }).strict(),
        z
          .object({
            kind: z.literal('available'),
            observationHash: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
            mediaType: z.literal('image/png'),
            body: z
              .string()
              .min(44)
              .max(Math.ceil(CHECKPOINT_OBSERVATION_LIMITS.maxBytes / 3) * 4),
          })
          .strict(),
      ]),
    ),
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
