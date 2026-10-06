import { z } from 'zod';

export const emailChangeRequestSchema = z
  .object({
    newEmail: z.string().min(1).max(512),
    password: z.string().min(1).max(1024),
  })
  .strict();
export type EmailChangeRequest = z.infer<typeof emailChangeRequestSchema>;
