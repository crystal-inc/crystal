import { z } from 'zod'
import { SchemaVersionSchema, Sha256HashSchema, WireIdSchema } from './evidence'

export const STUDY_ROLES = Object.freeze(['operator', 'evaluator', 'analyst'] as const)
export const STUDY_PHASES = Object.freeze(['setup', 'collecting', 'coverage-locked', 'unblinded', 'decided'] as const)
export const STUDY_REPRESENTATIONS = Object.freeze(['native-dsl-v1', 'html-css-v1'] as const)

export const STUDY_UI_LIMITS = Object.freeze({
  maxIdLength: 128,
  maxPromptLength: 8_000,
  maxConstraintLength: 1_000,
  maxConstraints: 64,
  maxRubricItems: 32,
  maxRubricTextLength: 2_000,
  maxProvenanceNoteLength: 2_000,
  maxCount: 1_000_000,
  maxElapsedMs: 31_536_000_000,
  maxTokenCount: 1_000_000_000,
  maxCostUsd: 1_000_000,
  maxRepairMinutes: 10_080,
  maxResultRows: STUDY_REPRESENTATIONS.length,
} as const)

export const StudyRoleSchema = z.enum(STUDY_ROLES)
export type StudyRole = z.infer<typeof StudyRoleSchema>

export const StudyPhaseSchema = z.enum(STUDY_PHASES)
export type StudyPhase = z.infer<typeof StudyPhaseSchema>

const OperatorCredentialScopeSchema = z.strictObject({
  studyId: WireIdSchema,
  role: z.literal('operator'),
  phase: StudyPhaseSchema,
})

const EvaluatorCredentialScopeSchema = z.strictObject({
  studyId: WireIdSchema,
  role: z.literal('evaluator'),
  phase: z.enum(['setup', 'collecting', 'coverage-locked']),
})

const AnalystCredentialScopeSchema = z.strictObject({
  studyId: WireIdSchema,
  role: z.literal('analyst'),
  phase: z.enum(['coverage-locked', 'unblinded', 'decided']),
})

export const StudyCredentialScopeSchema = z.discriminatedUnion('role', [
  OperatorCredentialScopeSchema,
  EvaluatorCredentialScopeSchema,
  AnalystCredentialScopeSchema,
]).transform(deepFreeze)
export type StudyCredentialScope = z.infer<typeof StudyCredentialScopeSchema>

const TimestampSchema = z.string().max(40).datetime({ offset: true })
const CountSchema = z.number().int().safe().nonnegative().max(STUDY_UI_LIMITS.maxCount)
const PositiveCountSchema = z.number().int().safe().positive().max(STUDY_UI_LIMITS.maxCount)
const UnitIntervalSchema = z.number().finite().min(0).max(1)
const BoundedNonBlankTextSchema = (maxLength: number) => z.string().max(maxLength).trim().min(1)

export const OpaqueStudyAssetRefSchema = z.strictObject({
  assetId: WireIdSchema,
  mediaType: z.literal('image/png'),
  sha256: Sha256HashSchema,
  expiresAt: TimestampSchema,
}).transform(deepFreeze)
export type OpaqueStudyAssetRef = z.infer<typeof OpaqueStudyAssetRefSchema>

const OperatorScopeSchema = OperatorCredentialScopeSchema

export const OperatorStudyStatusSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('operator-status'),
  scope: OperatorScopeSchema,
  runId: WireIdSchema,
  stage: z.enum(['preflight', 'planning', 'generating', 'materializing', 'rendering', 'terminal']),
  status: z.enum(['pending', 'running', 'complete', 'failed', 'cancelled', 'outcome-unknown']),
  traceId: WireIdSchema.optional(),
  elapsedMs: z.number().finite().nonnegative().max(STUDY_UI_LIMITS.maxElapsedMs),
  inputTokens: z.number().int().safe().nonnegative().max(STUDY_UI_LIMITS.maxTokenCount),
  outputTokens: z.number().int().safe().nonnegative().max(STUDY_UI_LIMITS.maxTokenCount),
  costUsd: z.number().finite().nonnegative().max(STUDY_UI_LIMITS.maxCostUsd),
  primaryNativePreview: OpaqueStudyAssetRefSchema.optional(),
  diagnosticBrowserPreview: OpaqueStudyAssetRefSchema.optional(),
}).transform(deepFreeze)
export type OperatorStudyStatus = z.infer<typeof OperatorStudyStatusSchema>

const CollectingEvaluatorScopeSchema = z.strictObject({
  studyId: WireIdSchema,
  role: z.literal('evaluator'),
  phase: z.literal('collecting'),
})

const ProgressEvaluatorScopeSchema = z.strictObject({
  studyId: WireIdSchema,
  role: z.literal('evaluator'),
  phase: z.enum(['setup', 'collecting', 'coverage-locked']),
})

const EvaluatorTaskSchema = z.strictObject({
  taskRef: WireIdSchema,
  prompt: BoundedNonBlankTextSchema(STUDY_UI_LIMITS.maxPromptLength),
  constraints: z.array(BoundedNonBlankTextSchema(STUDY_UI_LIMITS.maxConstraintLength)).max(STUDY_UI_LIMITS.maxConstraints),
})

const BlindedSideSchema = z.strictObject({
  sideId: WireIdSchema,
  asset: OpaqueStudyAssetRefSchema,
})

const EvaluatorRubricPromptSchema = z.strictObject({
  rubricItemId: WireIdSchema,
  prompt: BoundedNonBlankTextSchema(STUDY_UI_LIMITS.maxRubricTextLength),
})

export const BlindedEvaluatorAssignmentSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('blinded-evaluator-assignment'),
  scope: CollectingEvaluatorScopeSchema,
  assignmentId: WireIdSchema,
  pairId: WireIdSchema,
  task: EvaluatorTaskSchema,
  left: BlindedSideSchema,
  right: BlindedSideSchema,
  rubric: z.array(EvaluatorRubricPromptSchema).min(1).max(STUDY_UI_LIMITS.maxRubricItems),
}).superRefine(({ left, right, rubric }, context) => {
  if (left.sideId === right.sideId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['right', 'sideId'], message: 'Blinded side IDs must be distinct' })
  }
  if (left.asset.assetId === right.asset.assetId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['right', 'asset', 'assetId'], message: 'Blinded asset IDs must be distinct' })
  }
  addDuplicateRubricIssues(rubric, context)
}).transform(deepFreeze)
export type BlindedEvaluatorAssignment = z.infer<typeof BlindedEvaluatorAssignmentSchema>

const EvaluatorRubricResponseSchema = z.strictObject({
  rubricItemId: WireIdSchema,
  response: BoundedNonBlankTextSchema(STUDY_UI_LIMITS.maxRubricTextLength),
})

const EvaluatorAttestationSchema = z.strictObject({
  trainingComplete: z.literal(true),
  conflictOfInterest: z.boolean(),
  provenanceNote: BoundedNonBlankTextSchema(STUDY_UI_LIMITS.maxProvenanceNoteLength),
})

export const BlindedEvaluatorSubmissionSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('blinded-evaluator-submission'),
  scope: CollectingEvaluatorScopeSchema,
  assignmentId: WireIdSchema,
  choice: z.enum(['left', 'right', 'tie']),
  rubric: z.array(EvaluatorRubricResponseSchema).min(1).max(STUDY_UI_LIMITS.maxRubricItems),
  confidence: UnitIntervalSchema,
  estimatedRepairMinutes: z.number().finite().nonnegative().max(STUDY_UI_LIMITS.maxRepairMinutes),
  attestation: EvaluatorAttestationSchema,
}).superRefine(({ rubric }, context) => {
  addDuplicateRubricIssues(rubric, context)
}).transform(deepFreeze)
export type BlindedEvaluatorSubmission = z.infer<typeof BlindedEvaluatorSubmissionSchema>

export const BlindedEvaluatorProgressSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('blinded-evaluator-progress'),
  scope: ProgressEvaluatorScopeSchema,
  assignedCount: CountSchema,
  submittedCount: CountSchema,
  validCount: CountSchema,
  requiredCount: CountSchema,
  coverageComplete: z.boolean(),
}).superRefine(({ scope, assignedCount, submittedCount, validCount, requiredCount, coverageComplete }, context) => {
  if (submittedCount > assignedCount) addCountIssue(context, 'submittedCount', 'Submitted count cannot exceed assigned count')
  if (validCount > submittedCount) addCountIssue(context, 'validCount', 'Valid count cannot exceed submitted count')
  if (validCount > requiredCount) addCountIssue(context, 'validCount', 'Valid count cannot exceed required count')

  if (scope.phase === 'setup') {
    if (submittedCount !== 0) addCountIssue(context, 'submittedCount', 'Setup progress cannot contain submissions')
    if (validCount !== 0) addCountIssue(context, 'validCount', 'Setup progress cannot contain valid judgments')
    if (coverageComplete) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['coverageComplete'], message: 'Setup progress cannot be coverage-complete' })
    }
    return
  }

  if (coverageComplete !== (validCount >= requiredCount)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['coverageComplete'], message: 'Coverage completion must match the required valid judgment count' })
  }
  if (scope.phase === 'coverage-locked' && !coverageComplete) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['coverageComplete'], message: 'Coverage-locked progress must be complete' })
  }
}).transform(deepFreeze)
export type BlindedEvaluatorProgress = z.infer<typeof BlindedEvaluatorProgressSchema>

const CoverageLockSchema = z.strictObject({
  studyId: WireIdSchema,
  coverageLockId: WireIdSchema,
  sha256: Sha256HashSchema,
  lockedAt: TimestampSchema,
})

const PairCoverageSchema = z.strictObject({
  expected: CountSchema,
  evaluable: CountSchema,
  incomplete: CountSchema,
  covered: CountSchema,
})

const JudgmentCoverageSchema = z.strictObject({
  required: CountSchema,
  valid: CountSchema,
  rejected: CountSchema,
})

export const AnalystCoverageSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('analyst-coverage'),
  scope: z.strictObject({
    studyId: WireIdSchema,
    role: z.literal('analyst'),
    phase: z.enum(['coverage-locked', 'unblinded', 'decided']),
  }),
  coverageLock: CoverageLockSchema,
  pairs: PairCoverageSchema,
  judgments: JudgmentCoverageSchema,
}).superRefine(({ scope, coverageLock, pairs, judgments }, context) => {
  if (coverageLock.studyId !== scope.studyId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['coverageLock', 'studyId'], message: 'Coverage lock must belong to the scoped study' })
  }
  if (pairs.evaluable + pairs.incomplete !== pairs.expected) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['pairs', 'expected'], message: 'Expected pairs must equal evaluable plus incomplete pairs' })
  }
  if (pairs.covered !== pairs.expected) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['pairs', 'covered'], message: 'Coverage lock requires every expected pair to be covered' })
  }
  if (judgments.valid !== judgments.required) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['judgments', 'valid'], message: 'Coverage lock requires every required judgment to be valid' })
  }
}).transform(deepFreeze)
export type AnalystCoverage = z.infer<typeof AnalystCoverageSchema>

const UnblindingSchema = z.strictObject({
  studyId: WireIdSchema,
  unblindingId: WireIdSchema,
  coverageLockId: WireIdSchema,
  coverageLockSha256: Sha256HashSchema,
  unblindedAt: TimestampSchema,
})

const RepresentationSchema = z.enum(STUDY_REPRESENTATIONS)

const RepresentationResultSchema = z.strictObject({
  representation: RepresentationSchema,
  score: UnitIntervalSchema,
  interval: z.strictObject({ lower: UnitIntervalSchema, upper: UnitIntervalSchema }),
  pairCount: PositiveCountSchema,
}).superRefine(({ score, interval }, context) => {
  if (interval.lower > interval.upper) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['interval', 'upper'], message: 'Interval upper bound must not be below its lower bound' })
  }
  if (score < interval.lower || score > interval.upper) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['score'], message: 'Score must fall inside its interval' })
  }
})

const StudyDecisionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pending') }),
  z.strictObject({ kind: z.literal('winner'), representation: RepresentationSchema }),
  z.strictObject({ kind: z.literal('risk-order-fallback'), representation: RepresentationSchema }),
  z.strictObject({ kind: z.literal('no-decision'), reason: BoundedNonBlankTextSchema(STUDY_UI_LIMITS.maxRubricTextLength) }),
])

export const PostUnblindingResultsSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('post-unblinding-results'),
  scope: z.strictObject({
    studyId: WireIdSchema,
    role: z.literal('analyst'),
    phase: z.enum(['unblinded', 'decided']),
  }),
  coverageLock: CoverageLockSchema,
  unblinding: UnblindingSchema,
  results: z.array(RepresentationResultSchema).length(STUDY_UI_LIMITS.maxResultRows),
  decision: StudyDecisionSchema,
}).superRefine(({ scope, coverageLock, unblinding, results, decision }, context) => {
  if (coverageLock.studyId !== scope.studyId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['coverageLock', 'studyId'], message: 'Coverage lock must belong to the scoped study' })
  }
  if (unblinding.studyId !== scope.studyId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['unblinding', 'studyId'], message: 'Unblinding must belong to the scoped study' })
  }
  if (unblinding.coverageLockId !== coverageLock.coverageLockId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['unblinding', 'coverageLockId'], message: 'Unblinding must bind the exact coverage lock' })
  }
  if (unblinding.coverageLockSha256 !== coverageLock.sha256) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['unblinding', 'coverageLockSha256'], message: 'Unblinding must bind the exact coverage lock hash' })
  }
  if (Date.parse(unblinding.unblindedAt) < Date.parse(coverageLock.lockedAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['unblinding', 'unblindedAt'], message: 'Unblinding cannot precede the coverage lock' })
  }
  if (scope.phase === 'decided' && decision.kind === 'pending') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['decision'], message: 'A decided study cannot carry a pending decision' })
  }
  if (scope.phase === 'unblinded' && decision.kind !== 'pending') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['decision'], message: 'An unblinded study cannot carry a final decision' })
  }
  const seen = new Set<string>()
  for (const [index, result] of results.entries()) {
    if (seen.has(result.representation)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['results', index, 'representation'], message: 'Representation result rows must be unique' })
    }
    seen.add(result.representation)
  }
  for (const representation of STUDY_REPRESENTATIONS) {
    if (!seen.has(representation)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['results'], message: `Missing representation result: ${representation}` })
    }
  }
  if (decision.kind === 'winner' || decision.kind === 'risk-order-fallback') {
    if (!seen.has(decision.representation)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['decision', 'representation'], message: 'Selected representation must be present in results' })
    }
  }
  const expectedPairCount = results[0]?.pairCount
  for (const [index, result] of results.entries()) {
    if (result.pairCount !== expectedPairCount) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['results', index, 'pairCount'], message: 'Representation result pair counts must match' })
    }
  }
}).transform(deepFreeze)
export type PostUnblindingResults = z.infer<typeof PostUnblindingResultsSchema>

function addCountIssue(context: z.RefinementCtx, field: string, message: string): void {
  context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message })
}

function addDuplicateRubricIssues(
  rubric: readonly { rubricItemId: string }[],
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>()
  for (const [index, item] of rubric.entries()) {
    if (seen.has(item.rubricItemId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['rubric', index, 'rubricItemId'], message: 'Rubric item IDs must be unique' })
    }
    seen.add(item.rubricItemId)
  }
}

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (value === null || typeof value !== 'object') return value as DeepReadonly<T>
  for (const nestedValue of Object.values(value)) deepFreeze(nestedValue)
  return Object.freeze(value) as DeepReadonly<T>
}
