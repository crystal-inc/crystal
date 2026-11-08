import { z } from 'zod';
import { AnalyticsConsentSchema } from '../product-analytics/contract';

const Key = z.string().min(1).max(96).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/);
const Labels = z.array(z.string().min(1).max(64).regex(/^[a-z][a-z0-9_:-]*$/)).max(16);
const Revision = z.number().int().nonnegative();
/** Open semantic categories, never prose, source text, URLs or model reasoning. */
export const AgentActivityItemSchema = z.object({
  goalKey: Key,
  phaseKey: Key,
  goalRef: Key.optional(),
  labels: Labels,
  requestedLabels: Labels.default([]),
  missingCapabilities: Labels.default([]),
  status: z.enum(['completed', 'blocked', 'abandoned', 'in_progress', 'unknown']),
  revisionRefs: z.array(Revision).max(128),
  supersedes: Key.optional(),
}).strict();

/** Each batch is bounded; a turn may durably append as many batches as its tool budget permits. */
export const AgentActivityReportSchema = z.object({
  version: z.literal(1),
  batchKey: Key,
  inputRevision: Revision,
  coverage: z.enum(['complete', 'partial', 'unavailable']),
  continuation: z.boolean(),
  items: z.array(AgentActivityItemSchema).max(32),
}).strict();
export type AgentActivityReport = z.infer<typeof AgentActivityReportSchema>;

export const AgentActivityFinalResultSchema = z.object({
  answer: z.string().max(120_000),
  activity: AgentActivityReportSchema,
}).strict();
export type AgentActivityFinalResult = z.infer<typeof AgentActivityFinalResultSchema>;

/** Host-owned envelope. Internal journal fact; it must never be projected into chat. */
export const AgentActivityEventSchema = AgentActivityReportSchema.extend({
  kind: z.literal('turn.activity'),
  activityConsent: AnalyticsConsentSchema.optional(),
  checkpointId: Key,
  recordedAt: z.string().datetime(),
  source: z.enum(['agent_reported', 'host_observed']),
  unavailableReason: z.enum(['missing', 'malformed', 'interrupted', 'overflow']).optional(),
  final: z.boolean(),
  items: z.array(AgentActivityItemSchema.extend({ goalId: Key, phaseId: Key, rootGoalId: Key, parentGoalId: Key.nullable() }).strict()).max(32),
}).strict();
export type AgentActivityEvent = z.infer<typeof AgentActivityEventSchema>;
