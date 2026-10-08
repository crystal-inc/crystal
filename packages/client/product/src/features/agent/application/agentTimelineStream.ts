import type { AgentSessionEvent } from '@repo/api-contracts';
import { devTrace } from '@repo/shared';
import { orpcErrorCode } from '@/shared/api/orpcError';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvent,
  type AgentTimeline,
} from '../domain/agentTimeline';

export type AgentStreamConnection = 'connecting' | 'live' | 'reconnecting' | 'closed';
export interface AgentPendingTurn {
  readonly turnId: string;
  readonly text: string;
}
export interface AgentTimelineSnapshot {
  readonly timeline: AgentTimeline;
  readonly connection: AgentStreamConnection;
  /** Messages the server accepted whose `turn.queued` has not arrived yet. */
  readonly pending: readonly AgentPendingTurn[];
  /** Server clock at the explicit replay boundary; absent until this connection drains history. */
  readonly readyAtMs?: number;
  /** Bounded working scopes for a late canvas subscriber; contains no completed pulses. */
  readonly activeCanvasTargets?: readonly AgentSessionEvent[];
}

export const EMPTY_AGENT_TIMELINE_SNAPSHOT: AgentTimelineSnapshot = {
  timeline: EMPTY_AGENT_TIMELINE,
  connection: 'connecting',
  pending: [],
};
export const AGENT_STREAM_RECONNECT_DELAYS_MS: readonly number[] = [250, 500, 1_000, 2_000, 5_000];
/** Answers that will not change by asking again: the session is gone or no longer ours. */
const FINAL_CODES = new Set(['AGENT_NOT_FOUND', 'AGENT_ACCESS_DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND']);

export type OpenAgentEvents = (sinceSeq: number, signal: AbortSignal) => Promise<AsyncIterable<AgentSessionEvent>>;

export interface AgentTimelineStream {
  getSnapshot(): AgentTimelineSnapshot;
  subscribe(listener: () => void): () => void;
  /** Accepted events only; the timeline snapshot has advanced before each callback. */
  subscribeEvents(listener: (event: AgentSessionEvent) => void): () => void;
  notePending(turn: AgentPendingTurn): void;
  dispose(): void;
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

const delivered = (turn: AgentPendingTurn, timeline: AgentTimeline): boolean =>
  timeline.turns.some((candidate) => candidate.turnId === turn.turnId && candidate.userText !== null);

const EMPTY_CANVAS_TARGETS: readonly AgentSessionEvent[] = [];
// The shared stream retains only working scopes for late subscribers. Keep reconnect
// hydration bounded even when a turn fans out across many tools; trace any truncation.
export const MAX_ACTIVE_CANVAS_SCOPES = 64;
const samePath = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);
const withinPath = (path: readonly string[], ancestor: readonly string[]): boolean =>
  ancestor.every((id, index) => path[index] === id);

function activeCanvasTargetsAfterEvent(active: readonly AgentSessionEvent[], event: AgentSessionEvent): readonly AgentSessionEvent[] {
  if (event.turnId === null) return active;
  const payload = event.payload;
  switch (payload.kind) {
    case 'tool.canvas-targets': {
      const next = [...active.filter((candidate) => candidate.turnId !== event.turnId || !samePath(candidate.sessionPath, event.sessionPath) || candidate.payload.kind !== 'tool.canvas-targets' || candidate.payload.toolCallId !== payload.toolCallId), event];
      if (next.length > MAX_ACTIVE_CANVAS_SCOPES) devTrace('design-agent.canvas-targets-truncated', () => ({ count: next.length, capacity: MAX_ACTIVE_CANVAS_SCOPES }));
      return next.slice(-MAX_ACTIVE_CANVAS_SCOPES);
    }
    case 'tool.completed':
    case 'tool.canvas-committed':
    case 'tool.failed':
      return active.filter((candidate) => candidate.turnId !== event.turnId || !samePath(candidate.sessionPath, event.sessionPath) || candidate.payload.kind !== 'tool.canvas-targets' || candidate.payload.toolCallId !== payload.toolCallId);
    case 'turn.completed':
    case 'turn.failed':
    case 'turn.cancelled':
      return event.sessionPath.length === 0 ? EMPTY_CANVAS_TARGETS : active.filter((candidate) => !withinPath(candidate.sessionPath, event.sessionPath));
    case 'agent.completed': {
      const childPath = [...event.sessionPath, payload.childSessionId];
      return active.filter((candidate) => !withinPath(candidate.sessionPath, childPath));
    }
    default:
      return active;
  }
}

/**
 * One session's event log, followed live: opens `events(sinceSeq)`, folds what arrives, and on a
 * dropped or ended stream reopens from the last `seq` it folded (backoff 250 ms → 5 s, reset by any
 * event). The fold ignores re-delivered seqs, so a resume never doubles anything. A final answer
 * (`AGENT_NOT_FOUND`, `AGENT_ACCESS_DENIED`, …) closes it instead of retrying forever.
 */
export function createAgentTimelineStream(input: {
  open: OpenAgentEvents;
  reconnectDelaysMs?: readonly number[];
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}): AgentTimelineStream {
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: AgentSessionEvent) => void>();
  const delays = input.reconnectDelaysMs ?? AGENT_STREAM_RECONNECT_DELAYS_MS;
  const sleep = input.sleep ?? sleepUnlessAborted;
  const now = input.now ?? Date.now;
  let snapshot = EMPTY_AGENT_TIMELINE_SNAPSHOT;

  const publish = (next: AgentTimelineSnapshot): void => {
    if (next === snapshot) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  const setConnection = (connection: AgentStreamConnection): void => {
    if (snapshot.connection !== connection) {
      if (connection === 'reconnecting' || connection === 'closed') {
        const { readyAtMs: _readyAtMs, ...unready } = snapshot;
        // Reconnect keeps ongoing scopes for replay reconciliation. Permanent
        // closure revokes them so a late consumer cannot acquire dead activity.
        publish({ ...unready, connection, ...(connection === 'closed' ? { activeCanvasTargets: EMPTY_CANVAS_TARGETS } : {}) });
      } else publish({ ...snapshot, connection });
    }
  };
  const apply = (event: AgentSessionEvent): void => {
    if (event.payload.kind === 'stream.ready') {
      if (event.seq !== snapshot.timeline.lastSeq) {
        devTrace('design-agent.stream-ready-drift', () => ({ readySeq: event.seq, cursor: snapshot.timeline.lastSeq }));
        // The boundary repeats the replay cursor. Either direction means this
        // connection cannot certify a complete log; reopen from the folded cursor.
        throw new Error('Agent stream replay cursor drift');
      }
      const serverReadyAtMs = Date.parse(event.createdAt);
      const readyAtMs = Number.isFinite(serverReadyAtMs) ? serverReadyAtMs : now();
      publish({ ...snapshot, readyAtMs, connection: 'live' });
      for (const listener of [...eventListeners]) listener(event);
      return;
    }
    const timeline = foldAgentEvent(snapshot.timeline, event);
    if (timeline === snapshot.timeline) return;
    publish({ ...snapshot, timeline, connection: 'live', pending: snapshot.pending.filter((turn) => !delivered(turn, timeline)), activeCanvasTargets: activeCanvasTargetsAfterEvent(snapshot.activeCanvasTargets ?? EMPTY_CANVAS_TARGETS, event) });
    for (const listener of [...eventListeners]) listener(event);
  };

  void (async () => {
    let failures = 0;
    while (!controller.signal.aborted) {
      try {
        const events = await input.open(snapshot.timeline.lastSeq, controller.signal);
        setConnection('live');
        for await (const event of events) {
          failures = 0;
          apply(event);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = orpcErrorCode(error);
        if (code !== undefined && FINAL_CODES.has(code)) {
          setConnection('closed');
          return;
        }
      }
      if (controller.signal.aborted) return;
      setConnection('reconnecting');
      await sleep(delays[Math.min(failures, delays.length - 1)] ?? 5_000, controller.signal);
      failures += 1;
    }
  })();

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeEvents(listener) {
      eventListeners.add(listener);
      return () => { eventListeners.delete(listener); };
    },
    notePending(turn) {
      if (snapshot.pending.some((candidate) => candidate.turnId === turn.turnId) || delivered(turn, snapshot.timeline)) return;
      publish({ ...snapshot, pending: [...snapshot.pending, turn] });
    },
    dispose() {
      controller.abort();
      listeners.clear();
      eventListeners.clear();
      snapshot = { ...snapshot, activeCanvasTargets: EMPTY_CANVAS_TARGETS };
    },
  };
}
