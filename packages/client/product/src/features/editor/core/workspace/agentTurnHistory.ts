import type { WorkspaceDoc } from '@repo/workspace';
import { agentOriginFor, type AgentOrigin } from './agentOrigins';
import { rememberPreApplySelection } from './useUndo';

/**
 * An agent turn's writes in the document's history: held while the turn runs, so Cmd+Z and
 * Cmd+Shift+Z act only on the user's own edits, and landed on top as ONE undo step when it ends.
 *
 * A turn is a run id (`RealtimeAuthor.runId`, the root turn id of a hosted or on-device
 * agent turn). Its state comes from lifecycle sources (`attachAgentTurnLifecycle`, the agent
 * feature's document observer): a turn is held while a source is attached and has not reported
 * it ended, so a turn not reported yet stays out of reach too. Without any source attached
 * nothing can say a turn is still running: each write lands as soon as it is applied, joining
 * the turn's step when nothing came between. A write that arrives after its turn landed (the
 * end can be reported before the last write is applied) joins that step the same way.
 */
export type AgentTurnState = 'running' | 'ended';

/**
 * Who reports a state: `live` events are the turn's own log, in order; a `summary` (a polled
 * session listing) may be stale, so it never overrides a live state and never reopens a turn.
 */
export type AgentTurnAuthority = 'live' | 'summary';

type HeldTurn = ReturnType<WorkspaceDoc['undo']['holdAction']>;

interface Turn {
  readonly action: HeldTurn;
  writes: number;
}

interface KnownState {
  readonly state: AgentTurnState;
  readonly authority: AgentTurnAuthority;
}

interface DocumentTurns {
  readonly states: Map<string, KnownState>;
  readonly held: Map<string, Turn>;
  sources: number;
}

/** Turn states kept per document; the oldest go first. */
const STATE_LIMIT = 256;

// Live owners keyed weakly by their document: a destroyed document releases its turns.
const byDoc = new WeakMap<WorkspaceDoc, DocumentTurns>();

function turnsOf(doc: WorkspaceDoc): DocumentTurns {
  let turns = byDoc.get(doc);
  if (!turns) {
    turns = { states: new Map(), held: new Map(), sources: 0 };
    byDoc.set(doc, turns);
  }
  return turns;
}

function holds(turns: DocumentTurns, runId: string): boolean {
  return turns.sources > 0 && turns.states.get(runId)?.state !== 'ended';
}

function land(turns: DocumentTurns, runId: string): void {
  const turn = turns.held.get(runId);
  if (!turn) return;
  turns.held.delete(runId);
  turn.action.commit({ joinSameOrigin: true });
}

function settle(doc: WorkspaceDoc, turns: DocumentTurns, runId: string): void {
  const turn = turns.held.get(runId);
  if (turn && turn.writes === 0 && !holds(turns, runId)) land(turns, runId);
}

/**
 * One agent write of run `runId` is about to be applied: apply it under `origin`, and call
 * `end` once all of it is in (a write applied in parts ends after its last part).
 */
export function beginAgentTurnWrite(
  doc: WorkspaceDoc,
  runId: string,
): { readonly origin: AgentOrigin; end(): void } {
  const turns = turnsOf(doc);
  const origin = agentOriginFor(doc, runId, 'Agent');
  let turn = turns.held.get(runId);
  if (!turn) {
    // Undoing the turn restores the selection from before its first write.
    rememberPreApplySelection(doc);
    turn = {
      action: doc.undo.holdAction(origin, { includeExcluded: false }),
      writes: 0,
    };
    turns.held.set(runId, turn);
  }
  const owned = turn;
  owned.writes += 1;
  let ended = false;
  return {
    origin,
    end() {
      if (ended) return;
      ended = true;
      owned.writes -= 1;
      settle(doc, turns, runId);
    },
  };
}

/** Report what is known of turn `runId`; an ended turn lands once its writes are in. */
export function reportAgentTurn(
  doc: WorkspaceDoc,
  runId: string,
  state: AgentTurnState,
  authority: AgentTurnAuthority,
): void {
  const turns = turnsOf(doc);
  const known = turns.states.get(runId);
  if (
    authority === 'summary' &&
    known &&
    (known.authority === 'live' || state === 'running')
  )
    return;
  turns.states.delete(runId);
  turns.states.set(runId, { state, authority });
  while (turns.states.size > STATE_LIMIT)
    turns.states.delete(turns.states.keys().next().value!);
  settle(doc, turns, runId);
}

/**
 * A source of turn states is observing `doc`: from now on a turn is held until it is reported
 * ended. Releasing the last source lands every turn whose writes are in.
 */
export function attachAgentTurnLifecycle(doc: WorkspaceDoc): () => void {
  const turns = turnsOf(doc);
  turns.sources += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    turns.sources -= 1;
    for (const runId of [...turns.held.keys()]) settle(doc, turns, runId);
  };
}

/**
 * The document stops receiving agent writes (its connection closes): every held turn lands
 * now, as one step each, whatever its state.
 */
export function landAgentTurns(doc: WorkspaceDoc): void {
  const turns = byDoc.get(doc);
  if (!turns) return;
  for (const runId of [...turns.held.keys()]) land(turns, runId);
}
