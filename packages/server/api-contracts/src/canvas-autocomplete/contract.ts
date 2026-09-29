import { oc } from '@orpc/contract';
import { z } from 'zod';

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

/** Low-cardinality diagnostics; never include node IDs, attribute values, or design content. */
export const CanvasAutocompleteRejectionDetailSchema = z.enum([
  'parse-invalid-attr',
  'duplicate-id',
  'missing-component-source',
  'node-conversion',
  'parent-conversion',
]);
export type CanvasAutocompleteRejectionDetail = z.infer<
  typeof CanvasAutocompleteRejectionDetailSchema
>;

export const CanvasAutocompleteReportRequestSchema = z
  .object({
    workspaceId: z.string().min(1).max(200),
    requestId: z.string().min(1).max(80),
    decision: CanvasAutocompleteDecisionSchema,
    /** Why the client dropped the completions (`rejected` only). */
    rejection: CanvasAutocompleteRejectionReasonSchema.optional(),
    rejectionDetail: CanvasAutocompleteRejectionDetailSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.rejection !== undefined && value.decision !== 'rejected')
      ctx.addIssue({
        code: 'custom',
        path: ['rejection'],
        message: 'only a rejected decision carries a rejection reason',
      });
    if (
      value.rejectionDetail !== undefined &&
      (value.decision !== 'rejected' || value.rejection !== 'invalid-attrs')
    )
      ctx.addIssue({
        code: 'custom',
        path: ['rejectionDetail'],
        message: 'a rejection detail requires invalid-attrs',
      });
  });
export type CanvasAutocompleteReportRequest = z.infer<
  typeof CanvasAutocompleteReportRequestSchema
>;

export const canvasAutocompleteContract = {
  complete: oc
    .input(CanvasAutocompleteCompleteRequestSchema)
    .output(CanvasAutocompleteCompleteResponseSchema),
  report: oc
    .input(CanvasAutocompleteReportRequestSchema)
    .output(z.object({}).strict()),
};
