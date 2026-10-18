import { isTerminalPhase, type AgentTimelineTurn } from '../domain/agentTimeline';
import type { AgentTimelineRegistry } from './agentTimelineRegistry';

/** How one watched turn ended: its terminal turn, or the stream closing before it did. */
export type AgentTurnEnd =
  | { readonly kind: 'ended'; readonly turn: AgentTimelineTurn }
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
): Promise<AgentTurnEnd> {
  return new Promise((resolve) => {
    let settled = false;
    const release: { current?: () => void } = {};
    const check = () => {
      if (settled) return;
      const snapshot = timelines.getSnapshot(sessionId);
      const turn = snapshot.timeline.turns.find(
        (candidate) => candidate.turnId === turnId,
      );
      let end: AgentTurnEnd | null = null;
      if (turn && isTerminalPhase(turn.phase)) end = { kind: 'ended', turn };
      else if (snapshot.connection === 'closed') end = { kind: 'stream-closed' };
      if (!end) return;
      settled = true;
      release.current?.();
      resolve(end);
    };
    release.current = timelines.subscribe(sessionId, check);
    check();
  });
}
