import type { AgentTimelineEvent } from '../domain/agentTimeline';
import { noteAgentWork } from '@/shared/agent-work/agentWork';
import { noteAgentGeneration } from '@/shared/usage-milestones/usageMilestones';
import {
  createAgentTimelineStream,
  EMPTY_AGENT_TIMELINE_SNAPSHOT,
  type AgentPendingTurn,
  type AgentStreamObservation,
  type AgentTimelineSnapshot,
  type AgentTimelineStream,
  type OpenAgentEvents,
} from './agentTimelineStream';

export interface AgentTimelineRegistry {
  observe(
    sessionId: string,
    listener: (observation: AgentStreamObservation) => void,
  ): () => void;
  subscribe(sessionId: string, listener: () => void): () => void;
  subscribeEvents(
    sessionId: string,
    listener: (event: AgentTimelineEvent) => void,
  ): () => void;
  getSnapshot(sessionId: string): AgentTimelineSnapshot;
  notePending(sessionId: string, turn: AgentPendingTurn): void;
  retryConnection(sessionId: string): void;
  reset(sessionId: string): void;
  getRevision(sessionId: string): string;
  subscribeRevision(listener: () => void): () => void;
  dispose(): void;
}

interface Entry {
  stream: AgentTimelineStream;
  readonly listeners: Set<() => void>;
  readonly eventListeners: Set<(event: AgentTimelineEvent) => void>;
  readonly observations: Set<{
    listener: (observation: AgentStreamObservation) => void;
    release(): void;
  }>;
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
  // A unique registry lifetime also separates equal generations across accounts/services.
  let lifetime = crypto.randomUUID();
  const generations = new Map<string, number>();
  const revisionListeners = new Set<() => void>();
  const changedRevision = () => {
    for (const listener of revisionListeners) listener();
  };
  const createStream = (sessionId: string) =>
    createAgentTimelineStream({
      open: input.open(sessionId),
      ...(input.reconnectDelaysMs
        ? { reconnectDelaysMs: input.reconnectDelaysMs }
        : {}),
    });
  const connect = (entry: Entry) => {
    const stream = entry.stream;
    stream.subscribe(() => {
      if (entry.stream !== stream) return;
      for (const listener of [...entry.listeners]) listener();
    });
    stream.subscribeEvents((event) => {
      if (entry.stream !== stream) return;
      for (const listener of [...entry.eventListeners]) listener(event);
    });
    // Replayed history is neither an agent at work nor a new generation.
    stream.observe((observation) => {
      if (
        entry.stream !== stream ||
        observation.kind !== 'event' ||
        observation.delivery !== 'live'
      )
        return;
      // Its progress, not the open turn: one waiting for the user's answer can wait all night.
      noteAgentWork();
      // A top-level turn finishing is one agent generation.
      if (
        observation.event.payload.kind === 'turn.completed' &&
        observation.event.sessionPath.length === 0
      )
        noteAgentGeneration();
    });
  };
  const graceMs = input.graceMs ?? DEFAULT_GRACE_MS;

  const acquire = (sessionId: string): Entry => {
    let entry = entries.get(sessionId);
    if (!entry) {
      const created: Entry = {
        stream: createStream(sessionId),
        listeners: new Set(),
        eventListeners: new Set(),
        observations: new Set(),
        release: null,
      };
      connect(created);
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
    if (
      entry.listeners.size > 0 ||
      entry.eventListeners.size > 0 ||
      entry.release !== null
    )
      return;
    entry.release = setTimeout(() => {
      if (
        entries.get(sessionId) !== entry ||
        entry.listeners.size > 0 ||
        entry.eventListeners.size > 0
      )
        return;
      entry.stream.dispose();
      entries.delete(sessionId);
    }, graceMs);
  };

  return {
    retryConnection(sessionId) {
      entries.get(sessionId)?.stream.retryConnection();
    },
    getRevision: (sessionId) =>
      `${lifetime}:${generations.get(sessionId) ?? 0}`,
    subscribeRevision(listener) {
      revisionListeners.add(listener);
      return () => {
        revisionListeners.delete(listener);
      };
    },
    reset(sessionId) {
      generations.set(sessionId, (generations.get(sessionId) ?? 0) + 1);
      const entry = entries.get(sessionId);
      if (entry) {
        entry.stream.dispose();
        entry.stream = createStream(sessionId);
        connect(entry);
        for (const observation of entry.observations) {
          observation.release();
          observation.release = entry.stream.observe(observation.listener);
        }
        for (const listener of [...entry.listeners]) listener();
      }
      changedRevision();
    },
    observe(sessionId, listener) {
      const entry = acquire(sessionId);
      const hold = () => {};
      entry.listeners.add(hold);
      const observation = { listener, release: entry.stream.observe(listener) };
      entry.observations.add(observation);
      return () => {
        observation.release();
        entry.observations.delete(observation);
        entry.listeners.delete(hold);
        releaseLater(sessionId, entry);
      };
    },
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
    getSnapshot: (sessionId) =>
      entries.get(sessionId)?.stream.getSnapshot() ??
      EMPTY_AGENT_TIMELINE_SNAPSHOT,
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
      generations.clear();
      lifetime = crypto.randomUUID();
      changedRevision();
    },
  };
}
