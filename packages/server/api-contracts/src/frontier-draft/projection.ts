import { z } from 'zod'

// `z.unknown()` accepts an omitted object key. The projection needs presence, while deliberately
// leaving the downstream payload opaque and allowing any explicit value, including `null`.
const requiredOpaquePayload = () =>
  z.custom<unknown>((value) => value !== undefined, { message: 'Required' })

const ArtifactDigestSchema = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/, 'expected a sha256 digest')

export const FrontierDraftPlannedProjectionSchema = z.object({
  kind: z.literal('planned'),
  sections: z.array(z.object({ id: z.string(), intent: z.string() })),
})

export const FrontierDraftSectionCompleteProjectionSchema = z.object({
  kind: z.literal('section-complete'),
  sectionId: z.string(),
})

export const FrontierDraftCandidateRevisionProjectionSchema = z.object({
  kind: z.literal('candidate-revision'),
  runId: z.string(),
  candidateId: z.string(),
  revision: z.number().int().positive().safe(),
  baseRevision: z.number().int().nonnegative().safe().nullable(),
  sourceHash: ArtifactDigestSchema,
  revisionDigest: ArtifactDigestSchema,
  rootIds: z.array(z.string()).min(1),
  operations: requiredOpaquePayload(),
  snapshot: requiredOpaquePayload(),
  resources: requiredOpaquePayload(),
  diagnostics: requiredOpaquePayload(),
})

export const FrontierDraftCandidateReadyProjectionSchema = z.object({
  kind: z.literal('candidate-ready'),
  runId: z.string(),
  candidateId: z.string(),
  revision: z.number().int().positive().safe(),
  revisionDigest: ArtifactDigestSchema,
})

export const FrontierDraftFailedProjectionSchema = z.object({
  kind: z.literal('failed'),
})

const FrontierDraftProjectionEventBaseSchema = z.discriminatedUnion('kind', [
  FrontierDraftPlannedProjectionSchema,
  FrontierDraftSectionCompleteProjectionSchema,
  FrontierDraftCandidateRevisionProjectionSchema,
  FrontierDraftCandidateReadyProjectionSchema,
  FrontierDraftFailedProjectionSchema,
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
  })
