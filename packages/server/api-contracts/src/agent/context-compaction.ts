import { z } from 'zod';

/** Context maintenance is progress, independent of tools and visible messages. */
export const ContextCompactionActivitySchema = z
  .object({
    kind: z.literal('context.compaction'),
    status: z.enum(['running', 'completed']),
  })
  .strict();

export type ContextCompactionActivity = z.infer<
  typeof ContextCompactionActivitySchema
>;
