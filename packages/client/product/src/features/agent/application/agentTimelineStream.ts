import type { AgentSessionEvent } from '@repo/api-contracts';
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
}): AgentTimelineStream {
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  const delays = input.reconnectDelaysMs ?? AGENT_STREAM_RECONNECT_DELAYS_MS;
  const sleep = input.sleep ?? sleepUnlessAborted;
  let snapshot = EMPTY_AGENT_TIMELINE_SNAPSHOT;

  const publish = (next: AgentTimelineSnapshot): void => {
    if (next === snapshot) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  const setConnection = (connection: AgentStreamConnection): void => {
    if (snapshot.connection !== connection) publish({ ...snapshot, connection });
  };
  const apply = (event: AgentSessionEvent): void => {
    const timeline = foldAgentEvent(snapshot.timeline, event);
    if (timeline === snapshot.timeline) return;
    publish({ timeline, connection: 'live', pending: snapshot.pending.filter((turn) => !delivered(turn, timeline)) });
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
    notePending(turn) {
      if (snapshot.pending.some((candidate) => candidate.turnId === turn.turnId) || delivered(turn, snapshot.timeline)) return;
      publish({ ...snapshot, pending: [...snapshot.pending, turn] });
    },
    dispose() {
      controller.abort();
      listeners.clear();
    },
  };
}
