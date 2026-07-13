import { oc } from '@orpc/contract'
import {
  CancelPlanRequestSchema,
  CancelPlanResultSchema,
  PlanningRetryDataSchema,
  PlanTurnResultSchema,
  StartPlanRequestSchema,
} from './planning'

export const aiContract = {
  startPlan: oc
    .errors({
      PLANNING_RATE_LIMITED: {
        status: 429,
        message: 'Planning rate limit exceeded',
        data: PlanningRetryDataSchema,
      },
    })
    .input(StartPlanRequestSchema)
    .output(PlanTurnResultSchema),
  cancelPlan: oc.input(CancelPlanRequestSchema).output(CancelPlanResultSchema),
}
