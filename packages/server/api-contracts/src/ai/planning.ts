import { z } from 'zod'
import { GenerationBriefEnvelopeSchema, SchemaVersionSchema, Sha256HashSchema, WireIdSchema } from './evidence'
import { DesignIntentGraphSchema } from './intent'

export const UsageSummarySchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
  })
  .refine(({ inputTokens, outputTokens, totalTokens }) => totalTokens === inputTokens + outputTokens, {
    message: 'Total tokens must equal input plus output tokens',
    path: ['totalTokens'],
  })
export type UsageSummary = z.infer<typeof UsageSummarySchema>

export const PlanningIssueSchema = z.strictObject({
  code: z.enum(['invalid-evidence', 'rights-ineligible', 'policy-rejected', 'hash-mismatch', 'unsupported-intent', 'missing-context']),
  message: z.string().min(1).max(1_000),
  evidenceId: WireIdSchema.optional(),
})
export type PlanningIssue = z.infer<typeof PlanningIssueSchema>

export const ContextRequestSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    id: WireIdSchema,
    kind: z.enum(['component-variants', 'variable-definition', 'content', 'image']),
    resourceId: WireIdSchema,
    fields: z.array(z.enum(['structure', 'variants', 'variables', 'content', 'asset'])).min(1).max(5),
    reason: z.string().min(1).max(1_000),
  })
  .superRefine(({ fields }, context) => {
    const seen = new Set<string>()
    for (const [index, field] of fields.entries()) {
      if (seen.has(field)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['fields', index], message: `Duplicate request field: ${field}` })
      }
      seen.add(field)
    }
  })
export type ContextRequest = z.infer<typeof ContextRequestSchema>

export const ContextBudgetSchema = z.strictObject({
  rounds: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
})
export type ContextBudget = z.infer<typeof ContextBudgetSchema>

export const CompletePlanResultSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('complete'),
  intent: DesignIntentGraphSchema,
  usage: UsageSummarySchema,
  traceId: WireIdSchema,
})
export type CompletePlanResult = z.infer<typeof CompletePlanResultSchema>

export const NeedsContextPlanResultSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    kind: z.literal('needs-context'),
    sessionId: WireIdSchema,
    requests: z.array(ContextRequestSchema).min(1).max(32),
    remainingBudget: ContextBudgetSchema,
  })
  .superRefine(({ requests }, context) => {
    const seen = new Set<string>()
    for (const [index, request] of requests.entries()) {
      if (seen.has(request.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['requests', index, 'id'], message: `Duplicate context request ID: ${request.id}` })
      }
      seen.add(request.id)
    }
  })
export type NeedsContextPlanResult = z.infer<typeof NeedsContextPlanResultSchema>

export const ConditionInputRejectedResultSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('condition-input-rejected'),
  issues: z.array(PlanningIssueSchema).min(1).max(64),
  traceId: WireIdSchema,
})
export type ConditionInputRejectedResult = z.infer<typeof ConditionInputRejectedResultSchema>

export const InsufficientContextResultSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('insufficient-context'),
  issues: z.array(PlanningIssueSchema).min(1).max(64),
  traceId: WireIdSchema,
})
export type InsufficientContextResult = z.infer<typeof InsufficientContextResultSchema>

export const PlanTurnResultSchema = z.union([
  CompletePlanResultSchema,
  NeedsContextPlanResultSchema,
  ConditionInputRejectedResultSchema,
  InsufficientContextResultSchema,
])
export type PlanTurnResult = z.infer<typeof PlanTurnResultSchema>

export const StartPlanRequestSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  workspaceId: WireIdSchema,
  runId: WireIdSchema,
  idempotencyKey: WireIdSchema,
  clientTraceId: WireIdSchema,
  snapshotHash: Sha256HashSchema,
  envelopeHash: Sha256HashSchema,
  executionPolicyId: WireIdSchema,
  envelope: GenerationBriefEnvelopeSchema,
})
export type StartPlanRequest = z.infer<typeof StartPlanRequestSchema>

export const CancelPlanRequestSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  workspaceId: WireIdSchema,
  runId: WireIdSchema,
})
export type CancelPlanRequest = z.infer<typeof CancelPlanRequestSchema>

export const CancelPlanResultSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('cancelled'),
  workspaceId: WireIdSchema,
  runId: WireIdSchema,
})
export type CancelPlanResult = z.infer<typeof CancelPlanResultSchema>
