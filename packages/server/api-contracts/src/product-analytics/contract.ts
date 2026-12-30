import { oc } from '@orpc/contract';
import { z } from 'zod';
import { AgentTurnFailureCodeSchema } from '../agent/turn-failure';
import { AppUsageEventSchema } from '../app-usage/contract';
import { LegacyAnalyticsFeatureUsedSchema } from './compatibility/index';
import { IMPORT_FAILURE_CODE_LIST } from './importFailures';
import { IMPORT_SOURCES, IMPORT_WARNING_CODE_LIST } from './importWarnings';

const desktopPlatforms = ['macos', 'windows', 'linux'] as const;
type DesktopPlatform = (typeof desktopPlatforms)[number];
export function isDesktopPlatform(value: string): value is DesktopPlatform {
  return desktopPlatforms.some((platform) => platform === value);
}
const analyticsPlatform = z.enum([
  'web',
  'ios',
  'unknown',
  ...desktopPlatforms,
]);

const id = z.string().min(1).max(512);
const duration = z.number().int().min(0).max(86_400_000);
const status = z.enum(['started', 'succeeded', 'failed', 'cancelled']);
/** A model's catalog id: a short slug, never free text. */
const modelId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,79}$/);
/** A tool's name or a failure code: a short slug, never free text. */
const slug = z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/);
const count = z.number().int().min(0).max(10_000_000);
const agentTrace = {
  traceId: z.string().uuid().optional(),
  spanId: z.string().uuid().optional(),
  parentSpanId: z.string().uuid().optional(),
  attempt: count.optional(),
  sequence: count.optional(),
};
/** Features whose first use in an app session is counted (adoption, not activity). */
export const ANALYTICS_FEATURES = [
  'tool.frame',
  'tool.shapes',
  'tool.pen',
  'tool.text',
  'tool.comment',
  'comments',
  'comments.agent',
  'tool.components',
  'agent.panel',
  'tokens.panel',
  'browser',
] as const;
/** How a new design file was created: a closed vocabulary, never its name or contents. */
export const DOCUMENT_CREATION_ORIGINS = [
  'blank',
  'welcome',
  'duplicate',
  ...IMPORT_SOURCES,
] as const;
export type DocumentCreationOrigin = (typeof DOCUMENT_CREATION_ORIGINS)[number];

export const AnalyticsDataSchema = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('presence'), usage: AppUsageEventSchema })
    .strict(),
  z
    .object({
      type: z.enum(['app.started', 'app.ready']),
      /** Since the page started loading. */
      durationMs: duration.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('agent.turn'),
      status: z.enum([
        'started',
        'succeeded',
        'failed',
        'cancelled',
        'paused',
        'resumed',
      ]),
      engine: z.enum(['crystal', 'device']),
      model: modelId.optional(),
      failure: AgentTurnFailureCodeSchema.optional(),
      durationMs: duration.optional(),
      /** Tool calls the turn finished, and how many of them failed (at its end). */
      toolCalls: count.optional(),
      toolFailures: count.optional(),
      inputTokens: count.optional(),
      outputTokens: count.optional(),
      reasoningTokens: count.optional(),
      ...agentTrace,
    })
    .strict(),
  z
    .object({
      type: z.literal('agent.tool'),
      status: z.enum(['completed', 'failed', 'interrupted', 'refused']),
      engine: z.enum(['crystal', 'device']),
      tool: slug,
      model: modelId.optional(),
      code: slug.optional(),
      durationMs: duration.optional(),
      ...agentTrace,
    })
    .strict(),
  z
    .object({
      type: z.literal('agent.retry'),
      engine: z.enum(['crystal', 'device']),
      code: slug,
      category: slug.optional(),
      phase: slug.optional(),
      source: z.enum(['parent-abort', 'worker-error']).optional(),
      model: modelId.optional(),
      ...agentTrace,
    })
    .strict(),
  z
    .object({
      /** A document's size once it is open: pages, and nodes on the pages loaded so far. */
      type: z.literal('document.size'),
      pages: count,
      measuredPages: count,
      nodes: count,
      maxPageNodes: count,
    })
    .strict(),
  z
    .object({
      type: z.literal('feature.used'),
      feature: z.enum(ANALYTICS_FEATURES),
    })
    .strict(),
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
      type: z.literal('document.created'),
      origin: z.enum(DOCUMENT_CREATION_ORIGINS),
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
      /** One kind of warning an import reported, and how many times. */
      type: z.literal('import.warning'),
      source: z.enum(IMPORT_SOURCES),
      code: z.enum(IMPORT_WARNING_CODE_LIST),
      /** Names an `other` warning's kind: a slug, never the warning's text. */
      detail: slug.optional(),
      count,
    })
    .strict(),
  z
    .object({
      /**
       * Why an import that already created its file could not fill it. Only a
       * closed code: never the address, the file or the error's text.
       */
      type: z.literal('import.failed'),
      source: z.enum(IMPORT_SOURCES),
      code: z.enum(IMPORT_FAILURE_CODE_LIST),
      /** Who captured the page: Crystal's service, or this device. */
      engine: z.enum(['crystal', 'device']).optional(),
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
/** Optional metadata at turn admission. Carried in a header so released strict RPCs keep working. */
export const AGENT_ANALYTICS_HEADER = 'x-crystal-agent-analytics';
export const AgentAnalyticsOriginSchema = z
  .object({
    consent: AnalyticsConsentSchema,
    installId: z.string().uuid(),
    launchId: z.string().uuid(),
    platform: analyticsPlatform,
    build: z.string().regex(/^[a-zA-Z0-9._+-]{1,128}$/),
    storage: z.enum(['local', 'hosted']),
  })
  .strict();
export type AgentAnalyticsOrigin = z.infer<typeof AgentAnalyticsOriginSchema>;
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
    platform: analyticsPlatform,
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
    // Ingress also accepts durable events from clients predating feature retirement.
    data: z.union([AnalyticsDataSchema, LegacyAnalyticsFeatureUsedSchema]),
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
