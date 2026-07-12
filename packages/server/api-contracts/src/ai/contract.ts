import { oc } from '@orpc/contract'
import { CancelPlanRequestSchema, CancelPlanResultSchema, PlanTurnResultSchema, StartPlanRequestSchema } from './planning'

export const aiContract = {
  startPlan: oc.input(StartPlanRequestSchema).output(PlanTurnResultSchema),
  cancelPlan: oc.input(CancelPlanRequestSchema).output(CancelPlanResultSchema),
}
