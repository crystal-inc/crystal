import type { AgentSessionEvent } from '@repo/api-contracts';
import {
  createAgentTimelineStream,
  EMPTY_AGENT_TIMELINE_SNAPSHOT,
  type AgentPendingTurn,
  type AgentTimelineSnapshot,
  type AgentTimelineStream,
  type OpenAgentEvents,
} from './agentTimelineStream';

export interface AgentTimelineRegistry {
  subscribe(sessionId: string, listener: () => void): () => void;
  subscribeEvents(sessionId: string, listener: (event: AgentSessionEvent) => void): () => void;
  getSnapshot(sessionId: string): AgentTimelineSnapshot;
  notePending(sessionId: string, turn: AgentPendingTurn): void;
  dispose(): void;
}

interface Entry {
  readonly stream: AgentTimelineStream;
  readonly listeners: Set<() => void>;
  readonly eventListeners: Set<(event: AgentSessionEvent) => void>;
  release: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_GRACE_MS = 1_000;

/**
 * One live stream per session while anyone watches it. Not a cache: an entry lives exactly while it
 * has subscribers, plus `graceMs` so a StrictMode remount or a panel switch reuses the open stream;
 * then it is disposed and forgotten (owner: the AgentSessionService; teardown: `dispose`).
 */
export function createAgentTimelineRegistry(input: {
  open(sessionId: string): OpenAgentEvents;
  graceMs?: number;
  reconnectDelaysMs?: readonly number[];
}): AgentTimelineRegistry {
  const entries = new Map<string, Entry>();
  const graceMs = input.graceMs ?? DEFAULT_GRACE_MS;

  const acquire = (sessionId: string): Entry => {
    let entry = entries.get(sessionId);
    if (!entry) {
      const stream = createAgentTimelineStream({
        open: input.open(sessionId),
        ...(input.reconnectDelaysMs ? { reconnectDelaysMs: input.reconnectDelaysMs } : {}),
      });
      const created: Entry = { stream, listeners: new Set(), eventListeners: new Set(), release: null };
      stream.subscribe(() => {
        for (const listener of [...created.listeners]) listener();
      });
      stream.subscribeEvents((event) => {
        for (const listener of [...created.eventListeners]) listener(event);
      });
      entries.set(sessionId, created);
      entry = created;
    }
    if (entry.release !== null) {
      clearTimeout(entry.release);
      entry.release = null;
    }
    return entry;
  };

  const releaseLater = (sessionId: string, entry: Entry): void => {
    if (entry.listeners.size > 0 || entry.eventListeners.size > 0 || entry.release !== null) return;
    entry.release = setTimeout(() => {
      if (entries.get(sessionId) !== entry || entry.listeners.size > 0 || entry.eventListeners.size > 0) return;
      entry.stream.dispose();
      entries.delete(sessionId);
    }, graceMs);
  };

  return {
    subscribe(sessionId, listener) {
      const entry = acquire(sessionId);
      entry.listeners.add(listener);
      return () => {
        entry.listeners.delete(listener);
        releaseLater(sessionId, entry);
      };
    },
    subscribeEvents(sessionId, listener) {
      const entry = acquire(sessionId);
      entry.eventListeners.add(listener);
      return () => {
        entry.eventListeners.delete(listener);
        releaseLater(sessionId, entry);
      };
    },
    getSnapshot: (sessionId) => entries.get(sessionId)?.stream.getSnapshot() ?? EMPTY_AGENT_TIMELINE_SNAPSHOT,
    notePending(sessionId, turn) {
      const entry = acquire(sessionId);
      entry.stream.notePending(turn);
      releaseLater(sessionId, entry);
    },
    dispose() {
      for (const entry of entries.values()) {
        if (entry.release !== null) clearTimeout(entry.release);
        entry.stream.dispose();
        entry.listeners.clear();
        entry.eventListeners.clear();
      }
      entries.clear();
    },
  };
}
