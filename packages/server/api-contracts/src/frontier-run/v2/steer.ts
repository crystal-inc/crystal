import { z } from 'zod';
import { SteerCommandSchema } from './commands';
import { IdSchema, RunEventFencesSchema, Sha256Schema } from './identity';

/** Read-only preparation against the exact attachment that will submit STEER. */
export const PrepareSteerInputSchema = z
  .object({
    runId: IdSchema,
    expectedFences: RunEventFencesSchema,
    userText: SteerCommandSchema.shape.userText,
  })
  .strict();
export const PreparedSteerIdentitySchema = z
  .object({
    intentRevisionId: IdSchema,
    intentHash: Sha256Schema,
  })
  .strict();
export type PrepareSteerInputV1 = z.infer<typeof PrepareSteerInputSchema>;
export type PreparedSteerIdentityV1 = z.infer<
  typeof PreparedSteerIdentitySchema
>;
