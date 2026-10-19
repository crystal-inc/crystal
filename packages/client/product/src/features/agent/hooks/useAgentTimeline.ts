import { useCallback, useSyncExternalStore } from 'react';
import {
  EMPTY_AGENT_TIMELINE_SNAPSHOT,
  type AgentTimelineSnapshot,
} from '../application/agentTimelineStream';
import { useAgentSessionService } from '../context/AgentSessionContext';

const noSubscription = () => () => undefined;

/** The live timeline of one session; an empty one for a draft. */
export function useAgentTimeline(
  sessionId: string | null,
  documentId?: string,
): AgentTimelineSnapshot {
  const service = useAgentSessionService();
  const { timelines } = service;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (sessionId === null) return noSubscription();
      if (documentId) service.openReader?.(documentId, sessionId);
      return timelines.subscribe(sessionId, listener);
    },
    [service, timelines, sessionId, documentId],
  );
  const read = () =>
    sessionId === null
      ? EMPTY_AGENT_TIMELINE_SNAPSHOT
      : timelines.getSnapshot(sessionId);
  return useSyncExternalStore(subscribe, read, read);
}
