import {
  AgentChatComponentSchema,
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
  const { kind, id, references, ...component } = artifact;
  const current = AgentChatComponentSchema.safeParse(component);
  if (!current.success) return null;
  return {
    ...event,
    payload: {
      ...payload,
      artifact: { kind, id, references, ...current.data },
    },
  };
}
