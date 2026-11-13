import { z } from 'zod';

/** Shipped clients can replay this event from their durable offline outbox. */
export const LegacyAnalyticsFeatureUsedSchema = z
  .object({
    type: z.literal('feature.used'),
    feature: z.literal('focus-mode'),
  })
  .strict();
