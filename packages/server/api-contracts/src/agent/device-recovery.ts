import { z } from 'zod';

/** Reconciliation of existing device work, independent of provider inference and tools. */
export const DeviceRecoveryActivitySchema = z
  .object({
    kind: z.literal('device.recovery'),
    status: z.enum(['running', 'completed']),
  })
  .strict();

export type DeviceRecoveryActivity = z.infer<
  typeof DeviceRecoveryActivitySchema
>;
