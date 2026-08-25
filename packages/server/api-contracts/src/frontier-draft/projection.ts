import { z } from 'zod'

// `z.unknown()` accepts an omitted object key. The projection needs presence, while deliberately
// leaving the downstream payload opaque and allowing any explicit value, including `null`.
const requiredOpaquePayload = () =>
  z.custom<unknown>((value) => value !== undefined, { message: 'Required' })

const ArtifactDigestSchema = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/, 'expected a sha256 digest')

export const FrontierDraftRunEventEnvelopeSchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().positive().safe(),
  itemId: z.string().min(1),
  provenance: z.enum(['model', 'host']),
})

const hostEnvelope = {
  ...FrontierDraftRunEventEnvelopeSchema.shape,
  provenance: z.literal('host'),
}

const modelEnvelope = {
  ...FrontierDraftRunEventEnvelopeSchema.shape,
  provenance: z.literal('model'),
}

export const FrontierDraftPlannedProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('planned'),
  sections: z.array(z.object({ id: z.string(), intent: z.string() })),
})

export const FrontierDraftSectionCompleteProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('section-complete'),
  sectionId: z.string(),
})

export const FrontierDraftModelMessageProjectionSchema = z.object({
  ...modelEnvelope,
  kind: z.literal('model-message'),
  contentKind: z.literal('assistant-text'),
  messageId: z.string().min(1),
  phase: z.enum(['delta', 'complete']),
  text: z.string(),
  sectionId: z.string().min(1).optional(),
  attemptId: z.string().min(1).optional(),
})

export const FrontierDraftActivityProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('activity'),
  activityId: z.string().min(1),
  phase: z.enum(['started', 'completed']),
  label: z.string().min(1),
  sectionId: z.string().min(1).optional(),
  attemptId: z.string().min(1).optional(),
})

export const FrontierDraftModelOutputEndedProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('model-output-ended'),
})

export const FrontierDraftSectionPreviewProjectionSchema = z.object({
  sectionId: z.string().min(1),
  ordinal: z.number().int().nonnegative().safe(),
  attemptId: z.string().min(1),
  fragmentHash: ArtifactDigestSchema,
  rootNodeId: z.string().min(1),
  sectionComplete: z.boolean(),
})

export const FrontierDraftCandidateRevisionProjectionSchema = z.object({
  ...modelEnvelope,
  kind: z.literal('candidate-revision'),
  candidateId: z.string(),
  revision: z.number().int().positive().safe(),
  baseRevision: z.number().int().nonnegative().safe().nullable(),
  sourceHash: ArtifactDigestSchema,
  revisionDigest: ArtifactDigestSchema,
  plannedSectionCount: z.number().int().positive().safe().optional(),
  sectionPreviews: z
    .array(FrontierDraftSectionPreviewProjectionSchema)
    .min(1)
    .optional(),
  rootIds: z.array(z.string()).min(1),
  operations: requiredOpaquePayload(),
  snapshot: requiredOpaquePayload(),
  resources: requiredOpaquePayload(),
  diagnostics: requiredOpaquePayload(),
})

export const FrontierDraftCandidateReadyProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('candidate-ready'),
  candidateId: z.string(),
  revision: z.number().int().positive().safe(),
  revisionDigest: ArtifactDigestSchema,
})

export const FrontierDraftFailedProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('failed'),
})

export const FrontierDraftCancelledProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('cancelled'),
})

export const FrontierDraftPartialProjectionSchema = z.object({
  ...hostEnvelope,
  kind: z.literal('partial'),
  droppedSectionIds: z.array(z.string().min(1)).min(1),
})

const FrontierDraftProjectionEventBaseSchema = z.discriminatedUnion('kind', [
  FrontierDraftPlannedProjectionSchema,
  FrontierDraftSectionCompleteProjectionSchema,
  FrontierDraftModelMessageProjectionSchema,
  FrontierDraftActivityProjectionSchema,
  FrontierDraftModelOutputEndedProjectionSchema,
  FrontierDraftCandidateRevisionProjectionSchema,
  FrontierDraftCandidateReadyProjectionSchema,
  FrontierDraftFailedProjectionSchema,
  FrontierDraftCancelledProjectionSchema,
  FrontierDraftPartialProjectionSchema,
])

export const FrontierDraftProjectionEventSchema =
  FrontierDraftProjectionEventBaseSchema.superRefine((event, context) => {
    if (
      event.kind === 'candidate-revision' &&
      event.baseRevision !== null &&
      event.baseRevision >= event.revision
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baseRevision'],
        message: 'baseRevision must be less than revision',
      })
    }
    if (event.kind === 'candidate-revision') {
      if (
        (event.plannedSectionCount === undefined) !==
        (event.sectionPreviews === undefined)
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sectionPreviews'],
          message:
            'planned section count and section previews must appear together',
        })
        return
      }
      if (
        event.plannedSectionCount !== undefined &&
        event.sectionPreviews !== undefined
      ) {
        const plannedSectionCount = event.plannedSectionCount
        let previousOrdinal = -1
        const sectionIds = new Set<string>()
        const rootNodeIds = new Set<string>()
        event.sectionPreviews.forEach((preview, index) => {
          if (
            preview.ordinal >= plannedSectionCount ||
            preview.ordinal <= previousOrdinal ||
            sectionIds.has(preview.sectionId) ||
            rootNodeIds.has(preview.rootNodeId)
          ) {
            context.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['sectionPreviews', index],
              message:
                'section previews must be unique and strictly plan ordered',
            })
          }
          previousOrdinal = preview.ordinal
          sectionIds.add(preview.sectionId)
          rootNodeIds.add(preview.rootNodeId)
        })
      }
    }
  })
