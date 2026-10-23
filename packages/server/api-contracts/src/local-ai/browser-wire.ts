import { z } from 'zod';
import {
  BrowserInputSchema,
  BrowserExecutionSchema,
  type BrowserInput,
  type BrowserExecution,
} from '../browser';
export const BrowserCallSchema = z
  .object({
    workspaceId: z.string().min(1).max(512),
    operationId: z.string().min(1).max(512),
    input: z.custom<BrowserInput>(
      (value) => BrowserInputSchema.safeParse(value).success,
    ),
  })
  .strict();
export const BrowserExecutionWireSchema = z.custom<BrowserExecution>(
  (value) => BrowserExecutionSchema.safeParse(value).success,
);
