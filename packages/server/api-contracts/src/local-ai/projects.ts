import { z } from 'zod';

/** Desktop-local filesystem requests. Never part of the hosted execution protocol. */
export const LocalProjectRequestSchema = z
  .object({
    name: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
      .optional(),
    directory: z.string().min(1).max(4096).optional(),
  })
  .strict();
export const LocalProjectSchema = z
  .object({ directory: z.string().min(1).max(4096) })
  .strict();
export const LocalProjectErrorCodeSchema = z.enum([
  'INSUFFICIENT_SPACE',
  'DESTINATION_EXISTS',
  'INVALID_DESTINATION',
  'PREPARATION_FAILED',
  'STORAGE_FAILED',
  'BUSY',
  'DISPOSED',
]);
export type LocalProjectRequest = z.infer<typeof LocalProjectRequestSchema>;
export type LocalProject = z.infer<typeof LocalProjectSchema>;
export type LocalProjectErrorCode = z.infer<typeof LocalProjectErrorCodeSchema>;
