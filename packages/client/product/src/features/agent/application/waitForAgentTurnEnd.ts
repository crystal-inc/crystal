import {
  isTerminalPhase,
  type AgentTimelineTurn,
} from '../domain/agentTimeline';
import type { AgentTimelineRegistry } from './agentTimelineRegistry';

/** How one watched turn ended: its terminal turn, or the stream closing before it did. */
export type AgentTurnEnd =
  | { readonly kind: 'ended'; readonly turn: AgentTimelineTurn }
  /** Only with `orPaused`: the turn stopped without ending and can be resumed. */
  | { readonly kind: 'paused'; readonly turn: AgentTimelineTurn }
  | { readonly kind: 'stream-closed' };

/**
 * Resolve once turn `turnId` of session `sessionId` reaches a terminal phase,
 * watching the session's live timeline (which this subscription keeps open).
 * A stream that closes for good first resolves as `stream-closed` — the turn
 * may still finish on the server, but nothing here would ever see it.
 */
export function waitForAgentTurnEnd(
  timelines: AgentTimelineRegistry,
  sessionId: string,
  turnId: string,
  options?: {
    signal: AbortSignal;
    stopOnConnectionLost?: boolean;
    /** A pause settles the wait too: a paused turn will not end by itself. */
    orPaused?: boolean;
  },
): Promise<AgentTurnEnd> {
  return new Promise((resolve, reject) => {
    const signal = options?.signal;
    signal?.throwIfAborted();
    let settled = false;
    const release: { current?: () => void } = {};
    const settle = () => {
      settled = true;
      release.current?.();
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      settle();
      reject(signal?.reason);
    };
    const check = () => {
      if (settled) return;
      const snapshot = timelines.getSnapshot(sessionId);
      const turn = snapshot.timeline.turns.find(
        (candidate) => candidate.turnId === turnId,
      );
      let end: AgentTurnEnd | null = null;
      if (turn && isTerminalPhase(turn.phase)) end = { kind: 'ended', turn };
      else if (turn && options?.orPaused && turn.phase === 'paused')
        end = { kind: 'paused', turn };
      else if (
        snapshot.connection === 'closed' ||
        (options?.stopOnConnectionLost && snapshot.connection === 'lost')
      ) {
        end = { kind: 'stream-closed' };
      }
      if (!end) return;
      settle();
      resolve(end);
    };
    release.current = timelines.subscribe(sessionId, check);
    signal?.addEventListener('abort', abort, { once: true });
    check();
  });
}
