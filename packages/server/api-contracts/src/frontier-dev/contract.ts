import { oc } from '@orpc/contract'
import { z } from 'zod'

export const MAX_DEV_PROMPT_CHARS = 2_000
export const MAX_DEV_DESIGN_ROOTS = 24

export const GenerateDevDesignRequestSchema = z
  .object({
    prompt: z.string().trim().min(1).max(MAX_DEV_PROMPT_CHARS),
  })
  .strict()

export type GenerateDevDesignRequest = z.infer<
  typeof GenerateDevDesignRequestSchema
>

export const GenerateDevDesignResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    candidateId: z.string().min(1).max(128),
    rootIds: z
      .array(z.string().min(1).max(512))
      .min(1)
      .max(MAX_DEV_DESIGN_ROOTS),
    operations: z.unknown(),
    snapshot: z.unknown(),
    resources: z.unknown(),
  })
  .strict()

export type GenerateDevDesignResult = z.infer<
  typeof GenerateDevDesignResultSchema
>

export const frontierDevContract = {
  generateDesign: oc
    .input(GenerateDevDesignRequestSchema)
    .output(GenerateDevDesignResultSchema),
}
