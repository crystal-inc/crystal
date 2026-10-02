import { oc } from '@orpc/contract';
import { z } from 'zod';

export const UsageSurfaceSchema = z.enum(['account', 'onboarding', 'product']);
export type UsageSurface = z.infer<typeof UsageSurfaceSchema>;
export const AppUsageEventSchema = z
  .object({
    eventId: z.string().uuid(),
    visitId: z.string().uuid(),
    kind: z.enum(['opened', 'heartbeat', 'closed']),
    occurredAt: z.string().datetime({ offset: true }),
    surface: UsageSurfaceSchema,
    foregroundMsDelta: z.number().int().min(0).max(90000),
    activeMsDelta: z.number().int().min(0).max(90000),
  })
  .strict()
  .refine((event) => event.activeMsDelta <= event.foregroundMsDelta, {
    message: 'active duration exceeds foreground duration',
  });
export type AppUsageEvent = z.infer<typeof AppUsageEventSchema>;
export const AppUsageRecordSchema = z
  .object({ events: z.array(AppUsageEventSchema).min(1).max(20) })
  .strict();
export type AppUsageRecord = z.infer<typeof AppUsageRecordSchema>;
export const AppUsageAcknowledgementSchema = z
  .object({ accepted: z.number().int().min(0).max(20) })
  .strict();
export type AppUsageAcknowledgement = z.infer<
  typeof AppUsageAcknowledgementSchema
>;
export const appUsageContract = {
  record: oc.input(AppUsageRecordSchema).output(AppUsageAcknowledgementSchema),
};
