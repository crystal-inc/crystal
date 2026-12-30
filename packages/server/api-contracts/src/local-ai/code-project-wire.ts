import { z } from 'zod';
import {
  CodeProjectInputSchema,
  CodeProjectLocalResultSchema,
  CodeProjectResultSchema,
  type CodeProjectInput,
  type CodeProjectLocalResult,
  type CodeProjectResult,
} from './code-project';
export const CodeProjectCallSchema = z
  .object({
    workspaceId: z.string().min(1).max(512),
    operationId: z.string().min(1).max(512),
    input: z.union([
      z.custom<CodeProjectInput>(
        (value) => CodeProjectInputSchema.safeParse(value).success,
      ),
      z
        .object({
          action: z.literal('start_preview'),
          projectId: z.string().min(1).max(200),
        })
        .strict(),
    ]),
  })
  .strict();
export const CodeProjectWireResultSchema = z.custom<CodeProjectResult>(
  (value) => CodeProjectResultSchema.safeParse(value).success,
);
/** What the helper answers the native app: an agent-tool result or a code-link one. */
export const CodeProjectLocalWireResultSchema =
  z.custom<CodeProjectLocalResult>(
    (value) => CodeProjectLocalResultSchema.safeParse(value).success,
  );
