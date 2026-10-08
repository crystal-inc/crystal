import { useCallback, useSyncExternalStore } from 'react';
import { EMPTY_AGENT_TIMELINE_SNAPSHOT, type AgentTimelineSnapshot } from '../application/agentTimelineStream';
import { useAgentSessionService } from '../context/AgentSessionContext';

const noSubscription = () => () => undefined;

/** The live timeline of one session; an empty one for a draft. */
export function useAgentTimeline(sessionId: string | null): AgentTimelineSnapshot {
  const { timelines } = useAgentSessionService();
  const subscribe = useCallback(
    (listener: () => void) => (sessionId === null ? noSubscription() : timelines.subscribe(sessionId, listener)),
    [timelines, sessionId],
  );
  const read = () => (sessionId === null ? EMPTY_AGENT_TIMELINE_SNAPSHOT : timelines.getSnapshot(sessionId));
  return useSyncExternalStore(subscribe, read, read);
}
