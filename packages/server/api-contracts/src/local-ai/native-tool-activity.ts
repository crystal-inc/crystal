import { z } from 'zod';
import { LocalAiIdSchema } from './id';
import { LocalFilePathSchema } from './files';
export const LocalAiImageObservationSchema = z
  .object({
    kind: z.literal('image'),
    references: z.array(z.string().min(1).max(4096)).min(1).max(4).readonly(),
    path: LocalFilePathSchema,
    deviceId: LocalAiIdSchema.optional(),
  })
  .strict();
export type LocalAiImageObservation = z.infer<
  typeof LocalAiImageObservationSchema
>;

/** Provider-owned execution is progress, with references to live files for image observations. */
export const LocalAiNativeToolActivitySchema = z
  .object({
    kind: z.literal('native-tool.activity'),
    provider: z.enum(['claude', 'codex']),
    callId: LocalAiIdSchema.max(256),
    name: z.string().regex(/^[A-Za-z0-9_.:/-]{1,48}$/),
    status: z.enum(['running', 'completed', 'failed']),
    artifact: LocalAiImageObservationSchema.optional(),
  })
  .strict();
export type LocalAiNativeToolActivity = z.infer<
  typeof LocalAiNativeToolActivitySchema
>;
