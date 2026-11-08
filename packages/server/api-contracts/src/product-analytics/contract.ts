import { oc } from '@orpc/contract';
import { z } from 'zod';
import { AppUsageEventSchema } from '../app-usage/contract';

const id = z.string().min(1).max(512);
const duration = z.number().int().min(0).max(86_400_000);
const status = z.enum(['started', 'succeeded', 'failed', 'cancelled']);
export const AnalyticsDataSchema = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('presence'), usage: AppUsageEventSchema })
    .strict(),
  z.object({ type: z.enum(['app.started', 'app.ready']) }).strict(),
  z
    .object({
      type: z.literal('onboarding.step'),
      step: z.enum([
        'role',
        'discovery_source',
        'work_context',
        'company',
        'tools',
        'goals',
        'connect_ai',
        'complete',
      ]),
      status,
    })
    .strict(),
  z
    .object({
      type: z.literal('document.open'),
      documentId: id,
      status,
      durationMs: duration.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('work.persisted'),
      documentId: id,
      operationId: id,
      sequence: id,
      definitionVersion: z.literal(1),
    })
    .strict(),
  z
    .object({
      type: z.literal('output'),
      kind: z.enum(['export', 'import', 'share']),
      status,
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      code: z.enum([
        'unhandled-js',
        'unhandled-promise',
        'react',
        'document-open',
        'document-write',
        'export',
        'agent',
        'provider',
        'native',
        'sync',
      ]),
      documentId: id.optional(),
    })
    .strict(),
]);
export type AnalyticsData = z.infer<typeof AnalyticsDataSchema>;
export const AnalyticsConsentSchema = z
  .object({
    deviceId: z.string().uuid(),
    accountGeneration: z.number().int().nonnegative(),
    deviceGeneration: z.number().int().nonnegative(),
  })
  .strict();
export type AnalyticsConsent = z.infer<typeof AnalyticsConsentSchema>;
export const AnalyticsPurposesSchema = z
  .object({
    product: z.boolean(),
    replay: z.boolean(),
    diagnostics: z.boolean(),
  })
  .strict();
export const AnalyticsPrivacyPolicySchema = z
  .object({
    accountId: z.string(),
    subjectId: z.string().uuid(),
    deviceId: z.string().uuid(),
    accountGeneration: z.number().int().nonnegative(),
    deviceGeneration: z.number().int().nonnegative(),
    revision: z.number().int().nonnegative(),
    purposes: AnalyticsPurposesSchema,
    rawMemory: z.boolean(),
  })
  .strict();
export type AnalyticsPrivacyPolicy = z.infer<
  typeof AnalyticsPrivacyPolicySchema
>;
const erasureStatus = z.enum(['pending', 'needs_operator', 'completed']);
export const AnalyticsErasureStatusSchema = z
  .object({
    requestId: z.string().uuid(),
    status: erasureStatus,
    vendors: z.array(
      z
        .object({
          vendor: z.enum(['posthog', 'sentry']),
          status: z.enum([
            'pending',
            'submitted',
            'verifying',
            'completed',
            'needs_operator',
          ]),
          failureCode: z
            .string()
            .regex(/^[a-z0-9_]+$/)
            .max(96)
            .optional(),
        })
        .strict(),
    ),
  })
  .strict();
export const ProductAnalyticsEventSchema = z
  .object({
    schemaVersion: z.literal(1),
    consent: AnalyticsConsentSchema.optional(),
    eventId: z.string().uuid(),
    occurredAt: z.string().datetime({ offset: true }),
    installId: z.string().uuid(),
    launchId: z.string().uuid(),
    replaySessionId: z.string().uuid().optional(),
    platform: z.enum(['web', 'macos', 'ios', 'unknown']),
    build: z.string().min(1).max(128),
    storage: z.enum(['local', 'hosted', 'none']),
    actor: z.enum([
      'human',
      'agent',
      'external-mcp',
      'remote',
      'system',
      'unknown',
    ]),
    data: AnalyticsDataSchema,
  })
  .strict();
export type ProductAnalyticsEvent = z.infer<typeof ProductAnalyticsEventSchema>;
export const MAX_ANALYTICS_EVENT_BYTES = 8 * 1024;
export const ProductAnalyticsRecordSchema = z
  .object({ events: z.array(ProductAnalyticsEventSchema).min(1).max(20) })
  .strict();
export const ProductAnalyticsAckSchema = z
  .object({
    acceptedEventIds: z.array(z.string().uuid()).max(20),
    rejected: z
      .array(
        z
          .object({
            eventId: z.string().uuid(),
            code: z.enum(['expired', 'conflict', 'consent']),
          })
          .strict(),
      )
      .max(20),
    serverTime: z.string().datetime({ offset: true }),
  })
  .strict();
export type ProductAnalyticsAck = z.infer<typeof ProductAnalyticsAckSchema>;
export type AnalyticsErasureStatus = z.infer<
  typeof AnalyticsErasureStatusSchema
>;
export const productAnalyticsContract = {
  privacyGet: oc
    .input(z.object({ deviceId: z.string().uuid() }).strict())
    .output(AnalyticsPrivacyPolicySchema),
  privacyUpdate: oc
    .input(
      z
        .object({
          deviceId: z.string().uuid(),
          expectedRevision: z.number().int().nonnegative(),
          purposes: AnalyticsPurposesSchema,
          rawMemory: z.boolean().default(false),
        })
        .strict(),
    )
    .output(AnalyticsPrivacyPolicySchema),
  privacyErase: oc
    .input(z.object({ deviceId: z.string().uuid() }).strict())
    .output(
      z
        .object({ requestId: z.string().uuid(), status: erasureStatus })
        .strict(),
    ),
  privacyErasureStatus: oc
    .input(z.object({}).strict())
    .output(
      z.object({ requests: z.array(AnalyticsErasureStatusSchema) }).strict(),
    ),
  record: oc
    .input(ProductAnalyticsRecordSchema)
    .output(ProductAnalyticsAckSchema),
  reserve: oc
    .input(
      z
        .object({
          kind: z.enum(['error', 'replay', 'native-error']),
          consent: AnalyticsConsentSchema.optional(),
          bytes: z
            .number()
            .int()
            .min(0)
            .max(16 * 1024 * 1024)
            .optional(),
          identity: z.string().min(1).max(256),
        })
        .strict(),
    )
    .output(
      z
        .object({
          allowed: z.boolean(),
          expiresAt: z.string().datetime({ offset: true }),
        })
        .strict(),
    ),
};
