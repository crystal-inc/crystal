import { oc } from '@orpc/contract';
import { z } from 'zod';

const MAX_SERIALIZED_REQUEST_BYTES = 24 * 1024;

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
    context: z.string().max(12_000),
    candidates: z.array(CanvasAutocompleteCandidateSchema).min(1).max(12),
    contextual: z.boolean().optional(),
  })
  .strict()
  .superRefine((request, ctx) => {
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
      MAX_SERIALIZED_REQUEST_BYTES
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'serialized request exceeds 24 KiB',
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

export const CanvasAutocompleteDecisionSchema = z.discriminatedUnion('kind', [
  CanvasAutocompleteSelectedDecisionSchema,
  CanvasAutocompleteNoneDecisionSchema,
]);

export type CanvasAutocompleteDecision = z.infer<
  typeof CanvasAutocompleteDecisionSchema
>;

export const canvasAutocompleteContract = {
  select: oc
    .input(CanvasAutocompleteRequestSchema)
    .output(CanvasAutocompleteDecisionSchema),
};
