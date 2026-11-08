import { sha256 } from '@repo/shared';
import {
  AgentActivityEventSchema,
  type AnalyticsData,
} from '@repo/api-contracts';
import { isInternalAgentTool } from '@/features/agent/domain/agentInternalEvents';

/** Stable source identity makes replaying an existing journal feed idempotent. */
export function projectAgentFact(source: {
  sessionId: string;
  sessionPath?: readonly string[];
  turnId?: string | null;
  seq: number;
  createdAt?: string;
  payload: {
    kind: string;
    toolCallId?: string;
    name?: string | null;
    [key: string]: unknown;
  };
}): {
  eventId: string;
  occurredAt?: string;
  data: AnalyticsData;
  opportunity?: { eventId: string; data: AnalyticsData };
} | null {
  if (!source.turnId) return null;
  const payload = source.payload;
  if (isInternalAgentTool(payload.name)) return null;
  let data: AnalyticsData;
  let occurredAt = source.createdAt;
  if (payload.kind === 'turn.activity') {
    const parsed = AgentActivityEventSchema.safeParse(payload);
    if (!parsed.success) return null;
    const activity = parsed.data;
    if (
      activity.source === 'host_observed' &&
      (activity.coverage !== 'unavailable' ||
        activity.items.length !== 0 ||
        !activity.unavailableReason)
    )
      return null;
    if (activity.source === 'agent_reported' && activity.unavailableReason)
      return null;
    const path = source.sessionPath ?? [];
    data = {
      type: 'agent.activity',
      taskId: source.turnId,
      sessionId: path.at(-1) ?? source.sessionId,
      rootSessionId: source.sessionId,
      parentSessionId: path.length ? (path.at(-2) ?? source.sessionId) : null,
      sessionDepth: path.length,
      checkpointId: activity.checkpointId,
      source: activity.source,
      ...(activity.unavailableReason
        ? { unavailableReason: activity.unavailableReason }
        : {}),
      inputRevision: activity.inputRevision,
      coverage: activity.coverage,
      continuation: activity.continuation,
      final: activity.final,
      items: activity.items.map((item) => ({
        goalId: item.goalId,
        phaseId: item.phaseId,
        rootGoalId: item.rootGoalId,
        parentGoalId: item.parentGoalId,
        labels: item.labels,
        requestedLabels: item.requestedLabels,
        missingCapabilities: item.missingCapabilities,
        status: item.status,
        revisionRefs: item.revisionRefs,
        ...(item.supersedes ? { supersedes: item.supersedes } : {}),
      })),
    };
    occurredAt = activity.recordedAt;
  } else if (
    [
      'turn.started',
      'turn.completed',
      'turn.failed',
      'turn.cancelled',
    ].includes(payload.kind)
  ) {
    const status =
      payload.kind === 'turn.started'
        ? 'started'
        : payload.kind === 'turn.completed'
          ? 'completed'
          : payload.kind === 'turn.failed'
            ? 'failed'
            : 'cancelled';
    data = { type: 'agent.task', taskId: source.turnId, status };
  } else if (
    payload.toolCallId &&
    ['tool.started', 'tool.completed', 'tool.failed'].includes(payload.kind)
  ) {
    data = {
      type: 'agent.tool',
      taskId: source.turnId,
      toolCallId: payload.toolCallId,
      category: 'other',
      ...(typeof payload.name === 'string' &&
      /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,79}$/.test(payload.name)
        ? { name: payload.name }
        : {}),
      ...(typeof payload.code === 'string' &&
      /^[a-z][a-z0-9-]{1,63}$/.test(payload.code)
        ? { errorCode: payload.code }
        : {}),
      status:
        payload.kind === 'tool.started'
          ? 'started'
          : payload.kind === 'tool.failed'
            ? 'failed'
            : 'succeeded',
    };
  } else return null;
  const hash = sha256(
    JSON.stringify([source.sessionId, source.turnId, source.seq, payload.kind]),
  );
  const eventId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const reasons: Record<string, 'access' | 'missing-tool' | 'missing-context'> =
    {
      'permission-denied': 'access',
      forbidden: 'access',
      'tool-not-found': 'missing-tool',
      'missing-tool': 'missing-tool',
      'missing-context': 'missing-context',
    };
  const reason =
    payload.kind === 'tool.failed' && typeof payload.code === 'string'
      ? reasons[payload.code]
      : undefined;
  const opportunityHash = sha256(eventId + ':opportunity');
  const opportunityId = `${opportunityHash.slice(0, 8)}-${opportunityHash.slice(8, 12)}-4${opportunityHash.slice(13, 16)}-a${opportunityHash.slice(17, 20)}-${opportunityHash.slice(20, 32)}`;
  return {
    eventId,
    data,
    ...(reason
      ? {
          opportunity: {
            eventId: opportunityId,
            data: {
              type: 'agent.opportunity' as const,
              taskId: source.turnId,
              reason,
              evidence: 'observed' as const,
            },
          },
        }
      : {}),
    ...(occurredAt && Number.isFinite(Date.parse(occurredAt))
      ? { occurredAt }
      : {}),
  };
}

/** A report may contain many goals. Keep every item within the existing outbox
 * event budget, with deterministic identities across reconnects and replay. */
export function projectAgentFacts(
  source: Parameters<typeof projectAgentFact>[0],
): NonNullable<ReturnType<typeof projectAgentFact>>[] {
  const fact = projectAgentFact(source);
  if (!fact) return [];
  if (fact.data.type !== 'agent.activity' || fact.data.items.length < 2)
    return [fact];
  const activity = fact.data;
  return activity.items.map((item, index) => {
    const hash = sha256(JSON.stringify([fact.eventId, 'activity-item', index]));
    return {
      ...fact,
      eventId: `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`,
      data: {
        ...activity,
        items: [item],
        partIndex: index,
        partCount: activity.items.length,
      },
    };
  });
}
