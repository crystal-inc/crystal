import {
  AgentArtifactSchema,
  type AgentSessionEvent,
} from '@repo/api-contracts';
import type { AgentTimelineEvent } from '../domain/agentTimeline';

/** Admit persisted events into the current model before timeline projection. */
export function normalizeAgentTimelineEvent(
  event: AgentSessionEvent,
): AgentTimelineEvent | null {
  const payload = event.payload;
  if (payload.kind !== 'artifact.available') return { ...event, payload };
  const artifact = payload.artifact;
  if (artifact.kind !== 'ui')
    return { ...event, payload: { ...payload, artifact } };
  const parsed = AgentArtifactSchema.safeParse(artifact);
  if (!parsed.success || parsed.data.kind !== 'ui') return null;
  const { action } = parsed.data;
  if (action.type === 'open-focus') return null;
  return {
    ...event,
    payload: {
      ...payload,
      artifact: { ...parsed.data, action },
    },
  };
}
