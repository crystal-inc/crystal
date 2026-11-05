import { z } from 'zod';

export const AgentCanvasCommitReceiptSchema = z
  .object({
    generation: z.number().int().nonnegative(),
    serverSequence: z.number().int().min(1),
    stateHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  })
  .strict();
