import { oc } from '@orpc/contract'
import {
  CancelCandidateRequestSchema,
  CancelCandidateResultSchema,
  CandidateTurnResultSchema,
  GenerateCandidateRequestSchema,
} from './candidate'
import {
  CancelPlanRequestSchema,
  CancelPlanResultSchema,
  PlanningRetryDataSchema,
  PlanTurnResultSchema,
  StartPlanRequestSchema,
} from './planning'

/** Closed, server-owned public failures for starting a planning run. */
export const StartPlanErrorMap = {
  PILOT_DISABLED: { status: 403, message: 'AI planning pilot is disabled' },
  PILOT_UNAUTHORIZED: { status: 403, message: 'Actor is not authorized for the AI planning pilot' },
  INVALID_GENERATION_ENVELOPE: { status: 400, message: 'Generation envelope is invalid' },
  INVALID_GENERATION_HASH: { status: 409, message: 'Generation hash does not match the authorized input' },
  IDEMPOTENCY_CONFLICT: { status: 409, message: 'Idempotency key conflicts with an existing planning request' },
  PLANNING_RATE_LIMITED: {
    status: 429,
    message: 'Planning rate limit exceeded',
    data: PlanningRetryDataSchema,
  },
  PLANNING_CANCELLED: { status: 409, message: 'Planning request was cancelled' },
  PROVIDER_UNAVAILABLE: { status: 503, message: 'Planning provider is unavailable' },
  PROVIDER_SCHEMA_INVALID: { status: 502, message: 'Planning provider returned an invalid result' },
  CONTENT_BLOCKED: { status: 422, message: 'AI content was blocked' },
} as const

/** Closed subset that can cross the cancellation procedure. */
export const CancelPlanErrorMap = {
  PILOT_DISABLED: StartPlanErrorMap.PILOT_DISABLED,
  PILOT_UNAUTHORIZED: StartPlanErrorMap.PILOT_UNAUTHORIZED,
  INVALID_GENERATION_ENVELOPE: StartPlanErrorMap.INVALID_GENERATION_ENVELOPE,
  INVALID_GENERATION_HASH: StartPlanErrorMap.INVALID_GENERATION_HASH,
  PROVIDER_UNAVAILABLE: StartPlanErrorMap.PROVIDER_UNAVAILABLE,
} as const

/** Closed public failures for generation from a server-owned immutable plan artifact. */
export const GenerateCandidateErrorMap = {
  PILOT_DISABLED: StartPlanErrorMap.PILOT_DISABLED,
  PILOT_UNAUTHORIZED: StartPlanErrorMap.PILOT_UNAUTHORIZED,
  INVALID_PLAN_ARTIFACT: { status: 400, message: 'Plan artifact is invalid' },
  PLAN_ARTIFACT_EXPIRED: { status: 410, message: 'Plan artifact has expired' },
  INVALID_PLAN_HASH: { status: 409, message: 'Plan hash does not match the stored artifact' },
  IDEMPOTENCY_CONFLICT: { status: 409, message: 'Idempotency key conflicts with an existing candidate request' },
  CANDIDATE_CANCELLED: { status: 409, message: 'Candidate request was cancelled' },
  CANDIDATE_RATE_LIMITED: {
    status: 429,
    message: 'Candidate rate limit exceeded',
    data: PlanningRetryDataSchema,
  },
  CANDIDATE_BUDGET_EXCEEDED: { status: 422, message: 'Candidate cost budget exceeded' },
  PROVIDER_UNAVAILABLE: { status: 503, message: 'Candidate provider is unavailable' },
  PROVIDER_SCHEMA_INVALID: { status: 502, message: 'Candidate provider returned an invalid result' },
  CONTENT_BLOCKED: StartPlanErrorMap.CONTENT_BLOCKED,
} as const

/** Cancellation is identity-only and cannot expose plan artifact or provider details. */
export const CancelCandidateErrorMap = {
  PILOT_DISABLED: StartPlanErrorMap.PILOT_DISABLED,
  PILOT_UNAUTHORIZED: StartPlanErrorMap.PILOT_UNAUTHORIZED,
  PROVIDER_UNAVAILABLE: { status: 503, message: 'Candidate provider is unavailable' },
} as const

export const aiContract = {
  startPlan: oc
    .errors(StartPlanErrorMap)
    .input(StartPlanRequestSchema)
    .output(PlanTurnResultSchema),
  cancelPlan: oc
    .errors(CancelPlanErrorMap)
    .input(CancelPlanRequestSchema)
    .output(CancelPlanResultSchema),
  generateCandidate: oc
    .errors(GenerateCandidateErrorMap)
    .input(GenerateCandidateRequestSchema)
    .output(CandidateTurnResultSchema),
  cancelCandidate: oc
    .errors(CancelCandidateErrorMap)
    .input(CancelCandidateRequestSchema)
    .output(CancelCandidateResultSchema),
}
