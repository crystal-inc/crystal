import { oc } from '@orpc/contract'
import { z } from 'zod'

export const AgentModelSummarySchema = z
  .object({
    id: z.string().min(1),
    displayName: z.string().min(1),
  })
  .strict()

export type AgentModelSummary = z.infer<typeof AgentModelSummarySchema>

export const aiContract = {
  listModels: oc.output(z.array(AgentModelSummarySchema)),
}
