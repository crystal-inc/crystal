import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useAgentDocumentKey } from './useAgentDocumentKey';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import {
  EMPTY_AGENT_TIMELINE_SNAPSHOT,
  type AgentTimelineSnapshot,
} from '../application/agentTimelineStream';
import { useAgentSessionService } from '../context/AgentSessionContext';

const noSubscription = () => () => undefined;

/** A snapshot the chat may show: history has drained on this connection, or
 *  the stream has closed for good and what it folded is all there will be. */
const isSettled = (snapshot: AgentTimelineSnapshot): boolean =>
  snapshot.readyAtMs !== undefined || snapshot.connection === 'closed';

/**
 * The live timeline of one session; an empty one for a draft.
 *
 * Opening a session replays its log from the start, one event at a time, and
 * every intermediate fold is a state that never happened NOW: a turn that
 * finished days ago reads as running, timed from its start to the present.
 * The chat therefore shows only settled snapshots — while a replay is under
 * way it keeps the last settled one of this session (nothing, on first open).
 */
export function useAgentTimeline(
  sessionId: string | null,
  documentId?: string,
): AgentTimelineSnapshot {
  const binding = useOptionalWorkspaceDocumentBinding();
  const libraryId =
    binding?.ref.origin.kind === 'local'
      ? binding.ref.origin.libraryId
      : undefined;
  const documentKey = useAgentDocumentKey(documentId ?? '');
  const subscribedScope = useRef<string | null>(null);
  const service = useAgentSessionService();
  const { timelines } = service;
  const settled = useRef<{
    documentKey: string;
    sessionId: string;
    snapshot: AgentTimelineSnapshot;
  } | null>(null);
  const disconnected = useRef<AgentTimelineSnapshot | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (sessionId === null) return noSubscription();
      if (documentId) service.openReader?.(documentId, sessionId, libraryId);
      subscribedScope.current = documentKey;
      return timelines.subscribe(sessionId, listener);
    },
    [service, timelines, sessionId, documentId, documentKey, libraryId],
  );
  const read = () => {
    if (sessionId === null || subscribedScope.current !== documentKey)
      return EMPTY_AGENT_TIMELINE_SNAPSHOT;
    const snapshot = timelines.getSnapshot(sessionId);
    if (isSettled(snapshot)) {
      settled.current = { documentKey, sessionId, snapshot };
      return snapshot;
    }
    const previous =
      settled.current?.sessionId === sessionId &&
      settled.current.documentKey === documentKey
        ? settled.current.snapshot
        : EMPTY_AGENT_TIMELINE_SNAPSHOT;
    if (
      snapshot.connection === 'reconnecting' ||
      snapshot.connection === 'lost'
    ) {
      if (
        disconnected.current?.timeline !== previous.timeline ||
        disconnected.current?.pending !== previous.pending ||
        disconnected.current?.connection !== snapshot.connection
      )
        disconnected.current = { ...previous, connection: snapshot.connection };
      return disconnected.current;
    }
    return previous;
  };
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Whether the chat is still waiting for a session's history to drain — the
 * time `useAgentTimeline` holds back a replay. False for a draft.
 */
export function useAgentTimelineReplaying(sessionId: string | null): boolean {
  const { timelines } = useAgentSessionService();
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionId === null
        ? noSubscription()
        : timelines.subscribe(sessionId, listener),
    [timelines, sessionId],
  );
  const read = () =>
    sessionId !== null &&
    timelines.getSnapshot(sessionId).connection !== 'lost' &&
    !isSettled(timelines.getSnapshot(sessionId));
  return useSyncExternalStore(subscribe, read, read);
}
