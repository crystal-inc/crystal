import { oc } from '@orpc/contract'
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

export const aiContract = {
  startPlan: oc
    .errors(StartPlanErrorMap)
    .input(StartPlanRequestSchema)
    .output(PlanTurnResultSchema),
  cancelPlan: oc
    .errors(CancelPlanErrorMap)
    .input(CancelPlanRequestSchema)
    .output(CancelPlanResultSchema),
}
