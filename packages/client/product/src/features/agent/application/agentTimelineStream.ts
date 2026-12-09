import type {
  AgentSessionEvent as PersistedAgentSessionEvent,
  AgentSessionStreamItem,
} from '@repo/api-contracts';
import { devTrace, getDevTraceStore } from '@repo/shared';
import {
  AGENT_RECONNECT_DELAYS_MS,
  LOST_AGENT_RECONNECT_DELAY_MS,
} from '@/features/ai-agent/agentReconnectDelays';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { consumeStream } from './eventStreamIteration';
import { normalizeAgentTimelineEvent } from '../compatibility/index';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvent,
  type AgentTimeline,
  type AgentTimelineEvent,
} from '../domain/agentTimeline';

export type AgentStreamConnection =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'lost'
  | 'closed';
export interface AgentPendingTurn {
  readonly turnId: string;
  readonly text: string;
  readonly attachmentIds?: readonly string[];
  readonly fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
  readonly localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
}
export interface AgentTimelineSnapshot {
  readonly timeline: AgentTimeline;
  readonly connection: AgentStreamConnection;
  /** Messages the server accepted whose `turn.queued` has not arrived yet. */
  readonly pending: readonly AgentPendingTurn[];
  /** Server clock at the explicit replay boundary; absent until this connection drains history. */
  readonly readyAtMs?: number;
  /** Bounded working scopes for a late canvas subscriber; contains no completed pulses. */
  readonly activeCanvasTargets?: readonly AgentTimelineEvent[];
}

export const EMPTY_AGENT_TIMELINE_SNAPSHOT: AgentTimelineSnapshot = {
  timeline: EMPTY_AGENT_TIMELINE,
  connection: 'connecting',
  pending: [],
};
/** Answers that will not change by asking again: the session is gone or no longer ours. */
const FINAL_CODES = new Set([
  'AGENT_NOT_FOUND',
  'AGENT_ACCESS_DENIED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
]);

export type OpenAgentEvents = (
  sinceSeq: number,
  signal: AbortSignal,
) => Promise<AsyncIterable<AgentSessionStreamItem>>;

export type AgentStreamObservation =
  | {
      readonly kind: 'event';
      readonly event: AgentTimelineEvent;
      readonly delivery: 'history' | 'live';
    }
  | { readonly kind: 'ready' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'disconnected' };

export interface AgentTimelineStream {
  observe(listener: (observation: AgentStreamObservation) => void): () => void;
  getSnapshot(): AgentTimelineSnapshot;
  subscribe(listener: () => void): () => void;
  /** Accepted events only; the timeline snapshot has advanced before each callback. */
  subscribeEvents(listener: (event: AgentTimelineEvent) => void): () => void;
  retryConnection(): void;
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
  timeline.turns.some(
    (candidate) =>
      candidate.turnId === turn.turnId && candidate.userText !== null,
  );

const EMPTY_CANVAS_TARGETS: readonly AgentTimelineEvent[] = [];
// The shared stream retains only working scopes for late subscribers. Keep reconnect
// hydration bounded even when a turn fans out across many tools; trace any truncation.
export const MAX_ACTIVE_CANVAS_SCOPES = 64;
const samePath = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);
const withinPath = (
  path: readonly string[],
  ancestor: readonly string[],
): boolean => ancestor.every((id, index) => path[index] === id);

function activeCanvasTargetsAfterEvent(
  active: readonly AgentTimelineEvent[],
  event: AgentTimelineEvent,
): readonly AgentTimelineEvent[] {
  if (event.turnId === null) return active;
  const payload = event.payload;
  switch (payload.kind) {
    case 'tool.canvas-targets': {
      const next = [
        ...active.filter(
          (candidate) =>
            candidate.turnId !== event.turnId ||
            !samePath(candidate.sessionPath, event.sessionPath) ||
            candidate.payload.kind !== 'tool.canvas-targets' ||
            candidate.payload.toolCallId !== payload.toolCallId,
        ),
        event,
      ];
      if (next.length > MAX_ACTIVE_CANVAS_SCOPES)
        devTrace('design-agent.canvas-targets-truncated', () => ({
          count: next.length,
          capacity: MAX_ACTIVE_CANVAS_SCOPES,
        }));
      return next.slice(-MAX_ACTIVE_CANVAS_SCOPES);
    }
    case 'tool.completed':
    case 'tool.canvas-committed':
    case 'tool.failed':
      return active.filter(
        (candidate) =>
          candidate.turnId !== event.turnId ||
          !samePath(candidate.sessionPath, event.sessionPath) ||
          candidate.payload.kind !== 'tool.canvas-targets' ||
          candidate.payload.toolCallId !== payload.toolCallId,
      );
    case 'turn.completed':
    case 'turn.failed':
    case 'turn.cancelled':
    case 'turn.paused':
      return event.sessionPath.length === 0
        ? EMPTY_CANVAS_TARGETS
        : active.filter(
            (candidate) =>
              !withinPath(candidate.sessionPath, event.sessionPath),
          );
    case 'agent.completed': {
      const childPath = [...event.sessionPath, payload.childSessionId];
      return active.filter(
        (candidate) => !withinPath(candidate.sessionPath, childPath),
      );
    }
    default:
      return active;
  }
}

/**
 * One session's event log, followed live: opens `events(sinceSeq)`, folds what arrives, and on a
 * dropped or ended stream retries from the last folded `seq` with bounded backoff (250 ms → 5 s).
 * Only new durable events reset retries; replay/control frames cannot hide a broken connection.
 * Re-delivered seqs are ignored. Exhaustion exposes Retry and probes at a lower rate.
 * Final access failures close the stream.
 */
export function createAgentTimelineStream(input: {
  open: OpenAgentEvents;
  reconnectDelaysMs?: readonly number[];
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}): AgentTimelineStream {
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: AgentTimelineEvent) => void>();
  const observers = new Set<(observation: AgentStreamObservation) => void>();
  // Current lifecycle evidence for late document observers, never completed effects.
  const current = new Map<string, AgentTimelineEvent>();
  const terminals = new Map<string, AgentTimelineEvent>();
  const latestCommits = new Map<string, AgentTimelineEvent>();
  let caughtUp = false;
  const deliver = (
    observer: (observation: AgentStreamObservation) => void,
    observation: AgentStreamObservation,
  ) => {
    try {
      observer(observation);
    } catch (error) {
      console.error('Agent activity observer failed', error);
    }
  };
  const notify = (observation: AgentStreamObservation) => {
    for (const observer of [...observers]) deliver(observer, observation);
  };
  const track = (event: AgentTimelineEvent) => {
    const p = event.payload;
    const owner = `${event.turnId}:`;
    if (
      p.kind === 'turn.started' ||
      p.kind === 'turn.queued' ||
      p.kind === 'turn.resumed'
    )
      current.set(owner + 'run', event);
    if (p.kind === 'agent.spawned')
      current.set(`${p.childTurnId}:spawn`, event);
    if (p.kind === 'canvas.activity') {
      current.set(owner + 'context', event);
      if (p.phase === 'committed') latestCommits.set(owner, event);
      if (p.phase === 'started') current.set(owner + p.activityId, event);
      else current.delete(owner + p.activityId);
    }
    if (p.kind === 'tool.failed' || p.kind === 'tool.completed') {
      current.delete(owner + p.toolCallId);
      const context = current.get(owner + 'context')?.payload;
      if (
        context?.kind === 'canvas.activity' &&
        context.phase === 'started' &&
        context.activityId === p.toolCallId
      )
        current.delete(owner + 'context');
    }
    if (
      p.kind === 'turn.completed' ||
      p.kind === 'turn.failed' ||
      p.kind === 'turn.cancelled'
    ) {
      terminals.set(owner, event);
      for (const key of current.keys())
        if (key.startsWith(owner)) current.delete(key);
    }
    if (p.kind === 'turn.paused') {
      for (const key of current.keys())
        if (key.startsWith(owner)) current.delete(key);
    }
    if (p.kind === 'agent.completed') {
      terminals.set(`${p.childTurnId}:`, event);
      for (const key of current.keys())
        if (key.startsWith(`${p.childTurnId}:`)) current.delete(key);
    }
    while (terminals.size > 128)
      terminals.delete(terminals.keys().next().value!);
    while (latestCommits.size > 128)
      latestCommits.delete(latestCommits.keys().next().value!);
    while (current.size > 128) current.delete(current.keys().next().value!);
  };
  const delays = input.reconnectDelaysMs ?? AGENT_RECONNECT_DELAYS_MS;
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
      if (
        connection === 'reconnecting' ||
        connection === 'lost' ||
        connection === 'closed'
      ) {
        const { readyAtMs: _readyAtMs, ...unready } = snapshot;
        // Reconnect keeps ongoing scopes for replay reconciliation. Permanent
        // closure revokes them so a late consumer cannot acquire dead activity.
        publish({
          ...unready,
          connection,
          ...(connection === 'closed'
            ? { activeCanvasTargets: EMPTY_CANVAS_TARGETS }
            : {}),
        });
      } else publish({ ...snapshot, connection });
    }
  };
  /** The replay boundary: history has drained on this connection. */
  const markCaughtUp = (readyAtMs: number): void => {
    publish({ ...snapshot, readyAtMs, connection: 'live' });
    if (caughtUp) return;
    caughtUp = true;
    notify({ kind: 'ready' });
  };
  const apply = (rawEvent: PersistedAgentSessionEvent): void => {
    const event = normalizeAgentTimelineEvent(rawEvent);
    if (!event) {
      if (rawEvent.seq <= snapshot.timeline.lastSeq) return;
      // A retired UI record still belongs to the durable log and advances replay.
      publish({
        ...snapshot,
        timeline: { ...snapshot.timeline, lastSeq: rawEvent.seq },
        connection: 'live',
      });
      return;
    }
    if (event.payload.kind === 'stream.ready') {
      if (event.seq !== snapshot.timeline.lastSeq) {
        devTrace('design-agent.stream-ready-drift', () => ({
          readySeq: event.seq,
          cursor: snapshot.timeline.lastSeq,
        }));
        // The boundary repeats the replay cursor. Either direction means this
        // connection cannot certify a complete log; reopen from the folded cursor.
        throw new Error('Agent stream replay cursor drift');
      }
      const serverReadyAtMs = Date.parse(event.createdAt);
      markCaughtUp(Number.isFinite(serverReadyAtMs) ? serverReadyAtMs : now());
      for (const listener of [...eventListeners]) listener(event);
      return;
    }
    if (event.seq <= snapshot.timeline.lastSeq) return;
    const tracing = getDevTraceStore() !== null;
    const started = tracing ? performance.now() : 0;
    track(event);
    const delivery = caughtUp ? 'live' : 'history';
    notify({ kind: 'event', event, delivery });
    const beforeFold = tracing ? performance.now() : 0;
    const timeline = foldAgentEvent(snapshot.timeline, event);
    if (timeline === snapshot.timeline) return;
    const afterFold = tracing ? performance.now() : 0;
    publish({
      ...snapshot,
      timeline,
      connection: 'live',
      pending: snapshot.pending.filter((turn) => !delivered(turn, timeline)),
      activeCanvasTargets: activeCanvasTargetsAfterEvent(
        snapshot.activeCanvasTargets ?? EMPTY_CANVAS_TARGETS,
        event,
      ),
    });
    for (const listener of [...eventListeners]) listener(event);
    if (tracing) {
      const finished = performance.now();
      devTrace('design-agent.stream-event', () => ({
        kind: event.payload.kind,
        seq: event.seq,
        delivery,
        observeMs: beforeFold - started,
        foldMs: afterFold - beforeFold,
        publishMs: finished - afterFold,
        turnCount: timeline.turns.length,
        observers: observers.size,
        subscribers: listeners.size,
        eventSubscribers: eventListeners.size,
      }));
    }
  };

  let failures = 0;
  let retryWait: (() => void) | null = null;
  const waitForReconnect = async (ms: number): Promise<void> => {
    if (controller.signal.aborted) return;
    const waiting = new AbortController();
    const wake = () => waiting.abort();
    retryWait = wake;
    controller.signal.addEventListener('abort', wake, { once: true });
    try {
      await sleep(ms, waiting.signal);
    } finally {
      if (retryWait === wake) retryWait = null;
      controller.signal.removeEventListener('abort', wake);
    }
  };
  void (async () => {
    while (!controller.signal.aborted) {
      try {
        caughtUp = false;
        const events = await input.open(
          snapshot.timeline.lastSeq,
          controller.signal,
        );
        // A reader can open before the underlying request succeeds. Keep the
        // warning during a background probe until replay or new progress arrives.
        if (snapshot.connection !== 'lost') setConnection('live');
        await consumeStream(events, (event) => {
          if ('kind' in event) {
            // The `caught-up` control item; a `stream.ready` on this connection may already have certified it.
            if (!caughtUp) markCaughtUp(now());
          } else {
            const previousSeq = snapshot.timeline.lastSeq;
            apply(event);
            // Replayed/control items only prove transport opened; new progress rearms retries.
            if (snapshot.timeline.lastSeq > previousSeq) failures = 0;
          }
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = orpcErrorCode(error);
        if (code !== undefined && FINAL_CODES.has(code)) {
          if (code === 'AGENT_NOT_FOUND' || code === 'NOT_FOUND') {
            current.clear();
            terminals.clear();
            latestCommits.clear();
            publish({
              ...EMPTY_AGENT_TIMELINE_SNAPSHOT,
              connection: 'closed',
              activeCanvasTargets: EMPTY_CANVAS_TARGETS,
            });
          } else setConnection('closed');
          notify({ kind: 'closed' });
          return;
        }
      }
      if (controller.signal.aborted) return;
      caughtUp = false;
      notify({ kind: 'disconnected' });
      if (failures >= delays.length) {
        setConnection('lost');
        await waitForReconnect(LOST_AGENT_RECONNECT_DELAY_MS);
      } else {
        setConnection('reconnecting');
        const delay = delays[failures++]!;
        await waitForReconnect(delay);
      }
    }
  })();

  return {
    getSnapshot: () => snapshot,
    retryConnection() {
      if (controller.signal.aborted || snapshot.connection === 'closed') return;
      failures = 0;
      if (retryWait) {
        setConnection('reconnecting');
        retryWait();
      }
    },
    observe(listener) {
      observers.add(listener);
      for (const event of [
        ...new Map(
          [
            ...current.values(),
            ...terminals.values(),
            ...latestCommits.values(),
          ].map((e) => [e.seq, e]),
        ).values(),
      ].sort((a, b) => a.seq - b.seq))
        deliver(listener, { kind: 'event', event, delivery: 'history' });
      if (snapshot.connection === 'closed')
        deliver(listener, { kind: 'closed' });
      else if (caughtUp) deliver(listener, { kind: 'ready' });
      return () => {
        observers.delete(listener);
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeEvents(listener) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    notePending(turn) {
      if (
        snapshot.pending.some(
          (candidate) => candidate.turnId === turn.turnId,
        ) ||
        delivered(turn, snapshot.timeline)
      )
        return;
      publish({ ...snapshot, pending: [...snapshot.pending, turn] });
    },
    dispose() {
      controller.abort();
      listeners.clear();
      eventListeners.clear();
      snapshot = { ...snapshot, activeCanvasTargets: EMPTY_CANVAS_TARGETS };
      observers.clear();
      current.clear();
      terminals.clear();
      latestCommits.clear();
    },
  };
}
