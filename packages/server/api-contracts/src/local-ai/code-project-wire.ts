import { z } from 'zod';
import {
  CodeProjectInputSchema,
  CodeProjectResultSchema,
  type CodeProjectInput,
  type CodeProjectResult,
} from './code-project';
export const CodeProjectCallSchema = z
  .object({
    workspaceId: z.string().min(1).max(512),
    operationId: z.string().min(1).max(512),
    input: z.custom<CodeProjectInput>(
      (value) => CodeProjectInputSchema.safeParse(value).success,
    ),
  })
  .strict();
export const CodeProjectWireResultSchema = z.custom<CodeProjectResult>(
  (value) => CodeProjectResultSchema.safeParse(value).success,
);
