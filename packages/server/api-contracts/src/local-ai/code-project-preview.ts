import { z } from 'zod/v4';

/** Persisted startup recipe; the project already owns its working directory. */
export const CodeProjectPreviewConfigSchema = z.strictObject({
  command: z.string().trim().min(1).max(8192),
});
export type CodeProjectPreviewConfig = z.infer<
  typeof CodeProjectPreviewConfigSchema
>;

export const CodeProjectPreviewProcessSchema = z.strictObject({
  pid: z.number().int().positive().nullable(),
  processGroupId: z.number().int().positive().nullable(),
  logFile: z.string().min(1).max(4096).nullable(),
});
export const CodeProjectPreviewStateSchema = z.strictObject({
  ...CodeProjectPreviewProcessSchema.shape,
  attemptId: z.string().min(1).max(200).nullable(),
  phase: z.enum(['idle', 'starting', 'waiting', 'ready', 'failed', 'stopped']),
  url: z.string().nullable(),
  step: z.string().nullable(),
  error: z.string().max(2000).nullable(),
  logs: z.string().max(8000),
});
export type CodeProjectPreviewState = z.infer<
  typeof CodeProjectPreviewStateSchema
>;
