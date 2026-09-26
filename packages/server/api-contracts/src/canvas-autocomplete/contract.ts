import { oc } from '@orpc/contract';
import { z } from 'zod';

const MAX_SERIALIZED_REQUEST_BYTES = 24 * 1024;
const MAX_COMPOSITION_REQUEST_BYTES = 96 * 1024;
const CompositionIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((id) => id !== 'none', { message: 'id "none" is reserved' });

export const CanvasCompositionQuestionSchema = z
  .object({
    id: CompositionIdSchema,
    targetId: z.string().min(1).max(200),
    operation: z.string().min(1).max(300),
    options: z
      .array(
        z
          .object({
            id: CompositionIdSchema,
            description: z.string().min(1).max(600),
            /** Complete serialized change, separate from the short retrieval label.
             * Older clients may omit it; the selector must abstain on those options. */
            exactChange: z
              .string()
              .min(2)
              .max(32_000)
              .refine(
                (value) => {
                  try {
                    const parsed: unknown = JSON.parse(value);
                    return (
                      parsed !== null &&
                      typeof parsed === 'object' &&
                      !Array.isArray(parsed)
                    );
                  } catch {
                    return false;
                  }
                },
                { message: 'exactChange must be a complete JSON object' },
              )
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(96),
  })
  .strict();

export type CanvasCompositionQuestion = z.infer<
  typeof CanvasCompositionQuestionSchema
>;

export const CanvasCompositionChoiceSchema = z
  .object({
    questionId: CompositionIdSchema,
    optionId: z.union([CompositionIdSchema, z.literal('none')]),
    probability: z.number().min(0).max(1),
    /** Present only when a separate Noul assessment was performed (legacy).
     * Direct Choice evaluates the concrete edit against none in one question. */
    suitability: z.number().min(0).max(1).optional(),
    confidence: z.number().min(0).max(1),
    noneProbability: z.number().min(0).max(1),
  })
  .strict();

export type CanvasCompositionChoice = z.infer<
  typeof CanvasCompositionChoiceSchema
>;

export const CanvasAutocompleteCandidateSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9_-]+$/)
      .refine((id) => id !== 'none', {
        message: 'candidate id "none" is reserved',
      }),
    description: z.string().max(2_000),
  })
  .strict();

export const CanvasAutocompleteRequestSchema = z
  .object({
    workspaceId: z.string().min(1),
    requestId: z.string().min(1),
    context: z.string().max(40_000),
    candidates: z.array(CanvasAutocompleteCandidateSchema).max(12),
    composition: z
      .object({
        questions: z.array(CanvasCompositionQuestionSchema).min(1).max(64),
      })
      .strict()
      .optional(),
    contextual: z.boolean().optional(),
  })
  .strict()
  .superRefine((request, ctx) => {
    if (!request.composition) {
      if (request.context.length > 12_000)
        ctx.addIssue({
          code: 'custom',
          path: ['context'],
          message: 'legacy context exceeds 12000 characters',
        });
      if (request.candidates.length === 0)
        ctx.addIssue({
          code: 'custom',
          path: ['candidates'],
          message: 'legacy requests require a candidate',
        });
    }
    const questionIds = new Set<string>();
    for (const [index, question] of (
      request.composition?.questions ?? []
    ).entries()) {
      if (questionIds.has(question.id))
        ctx.addIssue({
          code: 'custom',
          path: ['composition', 'questions', index, 'id'],
          message: `duplicate question id: ${question.id}`,
        });
      questionIds.add(question.id);
      const optionIds = new Set<string>();
      for (const option of question.options) {
        if (optionIds.has(option.id))
          ctx.addIssue({
            code: 'custom',
            path: ['composition', 'questions', index, 'options'],
            message: `duplicate option id: ${option.id}`,
          });
        optionIds.add(option.id);
      }
    }
    const candidateIds = new Set<string>();
    for (const candidate of request.candidates) {
      if (candidateIds.has(candidate.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['candidates'],
          message: `duplicate candidate id: ${candidate.id}`,
        });
      }
      candidateIds.add(candidate.id);
    }

    if (
      new TextEncoder().encode(JSON.stringify(request)).byteLength >
      (request.composition
        ? MAX_COMPOSITION_REQUEST_BYTES
        : MAX_SERIALIZED_REQUEST_BYTES)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: `serialized request exceeds ${request.composition ? 96 : 24} KiB`,
      });
    }
  });

export type CanvasAutocompleteRequest = z.infer<
  typeof CanvasAutocompleteRequestSchema
>;

const DecisionMetadataSchema = z.object({
  model: z.string(),
  inputTokens: z.number().int().nonnegative(),
  elapsedMs: z.number().nonnegative(),
  /** Distribution shape, not the probability that the user will accept. */
  confidence: z.number().min(0).max(1).optional(),
  noneProbability: z.number().min(0).max(1).optional(),
  ranking: z
    .array(
      z
        .object({
          candidateId: z.string(),
          probability: z.number().min(0).max(1),
          suitability: z.number().min(0).max(1),
        })
        .strict(),
    )
    .max(12)
    .optional(),
});

const CanvasAutocompleteSelectedDecisionSchema = DecisionMetadataSchema.extend({
  kind: z.literal('selected'),
  candidateId: z.string(),
  probability: z.number().min(0).max(1),
  margin: z.number().min(0).max(1),
  suitability: z.number().min(0).max(1).optional(),
}).strict();

const CanvasAutocompleteNoneDecisionSchema = DecisionMetadataSchema.extend({
  kind: z.literal('none'),
  reason: z.enum([
    'abstained',
    'low-confidence',
    'unavailable',
    'timeout',
    'rate-limited',
    'invalid-response',
    'provider-error',
  ]),
  model: z.string().nullable(),
}).strict();

const CanvasSemanticHypothesesSchema = z
  .array(
    z
      .object({
        label: z.string().min(1).max(80),
        probability: z.number().min(0).max(1),
      })
      .strict(),
  )
  .max(5);

const CanvasUnderstandingSchema = z
  .object({
    roles: z
      .array(
        z
          .object({
            elementId: z.string().min(1).max(200),
            hypotheses: CanvasSemanticHypothesesSchema,
          })
          .strict(),
      )
      .max(32),
    activity: CanvasSemanticHypothesesSchema,
    roleCache: z.enum(['hit', 'partial', 'miss', 'unavailable']),
  })
  .strict();

const CanvasAutocompleteComposedDecisionSchema = z
  .object({
    kind: z.literal('composed'),
    choices: z.array(CanvasCompositionChoiceSchema).min(1).max(64),
    understanding: CanvasUnderstandingSchema.optional(),
    model: z.string(),
    inputTokens: z.number().int().nonnegative(),
    elapsedMs: z.number().nonnegative(),
  })
  .strict();

export const CanvasAutocompleteLegacyDecisionSchema = z.discriminatedUnion(
  'kind',
  [
    CanvasAutocompleteSelectedDecisionSchema,
    CanvasAutocompleteNoneDecisionSchema,
    CanvasAutocompleteComposedDecisionSchema,
  ],
);

export type CanvasAutocompleteLegacyDecision = z.infer<
  typeof CanvasAutocompleteLegacyDecisionSchema
>;

export const MAX_COMPLETE_REQUEST_BYTES = 64 * 1024;
const MAX_EDIT_HISTORY_ENTRIES = 8;
const encoder = new TextEncoder();

export const CanvasAutocompleteShapeSchema = z.enum(['insert', 'edit']);
export type CanvasAutocompleteShape = z.infer<
  typeof CanvasAutocompleteShapeSchema
>;

export const CanvasAutocompleteCompleteRequestSchema = z
  .object({
    workspaceId: z.string().min(1).max(200),
    requestId: z.string().min(1).max(80),
    shape: CanvasAutocompleteShapeSchema,
    /** FIM prefix, or for `edit` the whole window as current file content. */
    prompt: z.string().min(1).max(MAX_COMPLETE_REQUEST_BYTES),
    /** FIM suffix (insert only). */
    suffix: z.string().max(MAX_COMPLETE_REQUEST_BYTES).optional(),
    /** Editable region including the `<|cursor|>` marker (edit only). */
    region: z.string().min(1).max(MAX_COMPLETE_REQUEST_BYTES).optional(),
    /** Unified diffs, oldest first, newest last (edit only). */
    editHistory: z
      .array(z.string().min(1).max(8_000))
      .max(MAX_EDIT_HISTORY_ENTRIES)
      .optional(),
    k: z.number().int().min(1).max(3),
    maxTokens: z.number().int().min(1).max(2048).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.shape === 'insert' && value.region !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['region'],
        message: 'an insert request has no region',
      });
    if (value.shape === 'insert' && value.editHistory !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['editHistory'],
        message: 'an insert request has no edit history',
      });
    if (value.shape === 'edit' && value.region === undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['region'],
        message: 'an edit request needs a region',
      });
    if (value.shape === 'edit' && value.suffix !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['suffix'],
        message: 'an edit request has no suffix',
      });
    const bytes =
      encoder.encode(value.prompt).byteLength +
      encoder.encode(value.suffix ?? '').byteLength +
      encoder.encode(value.region ?? '').byteLength +
      (value.editHistory ?? []).reduce(
        (sum, entry) => sum + encoder.encode(entry).byteLength,
        0,
      );
    if (bytes > MAX_COMPLETE_REQUEST_BYTES)
      ctx.addIssue({
        code: 'custom',
        // The ceiling bounds the text fields together, so it belongs to the request.
        path: [],
        message: `request text exceeds ${MAX_COMPLETE_REQUEST_BYTES} bytes`,
      });
  });
export type CanvasAutocompleteCompleteRequest = z.infer<
  typeof CanvasAutocompleteCompleteRequestSchema
>;

export const CanvasAutocompleteCompletionSchema = z
  .object({
    text: z.string(),
    finishReason: z.enum(['stop', 'length', 'error']),
    latencyMs: z.number().int().min(0),
  })
  .strict();
export type CanvasAutocompleteCompletion = z.infer<
  typeof CanvasAutocompleteCompletionSchema
>;

export const CanvasAutocompleteCompleteResponseSchema = z
  .object({
    completions: z.array(CanvasAutocompleteCompletionSchema).max(3),
    timings: z
      .object({
        totalMs: z.number().int().min(0),
        providerMs: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();
export type CanvasAutocompleteCompleteResponse = z.infer<
  typeof CanvasAutocompleteCompleteResponseSchema
>;

export const CanvasAutocompleteDecisionSchema = z.enum([
  'accepted',
  'dismissed',
  'ignored',
  'superseded',
  'rejected',
]);
export type CanvasAutocompleteDecision = z.infer<
  typeof CanvasAutocompleteDecisionSchema
>;

/** Closed so a report can never carry design content. */
export const CanvasAutocompleteRejectionReasonSchema = z.enum([
  'unparseable',
  'out-of-window',
  'forbidden-op',
  'cannot-accept-child',
  'invalid-attrs',
  'collision',
  'budget',
  'nothing-left',
  'no-consensus',
]);
export type CanvasAutocompleteRejectionReason = z.infer<
  typeof CanvasAutocompleteRejectionReasonSchema
>;

export const CanvasAutocompleteReportRequestSchema = z
  .object({
    workspaceId: z.string().min(1).max(200),
    requestId: z.string().min(1).max(80),
    decision: CanvasAutocompleteDecisionSchema,
    /** Why the client dropped the completions (`rejected` only). */
    rejection: CanvasAutocompleteRejectionReasonSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.rejection !== undefined && value.decision !== 'rejected')
      ctx.addIssue({
        code: 'custom',
        path: ['rejection'],
        message: 'only a rejected decision carries a rejection reason',
      });
  });
export type CanvasAutocompleteReportRequest = z.infer<
  typeof CanvasAutocompleteReportRequestSchema
>;

export const canvasAutocompleteContract = {
  select: oc
    .input(CanvasAutocompleteRequestSchema)
    .output(CanvasAutocompleteLegacyDecisionSchema),
  complete: oc
    .input(CanvasAutocompleteCompleteRequestSchema)
    .output(CanvasAutocompleteCompleteResponseSchema),
  report: oc
    .input(CanvasAutocompleteReportRequestSchema)
    .output(z.object({}).strict()),
};
