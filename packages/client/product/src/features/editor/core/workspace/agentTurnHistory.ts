import type { WorkspaceDoc } from '@repo/workspace';
import { agentOriginFor, type AgentOrigin } from './agentOrigins';
import { forgetPreApplySelection, rememberPreApplySelection } from './useUndo';

/**
 * An agent turn's writes in the document's history: held while the turn runs, so Cmd+Z and
 * Cmd+Shift+Z act only on the user's own edits, and landed on top as ONE undo step once it
 * has ended and its writes have gone quiet. Landing never takes the user's redo.
 *
 * A turn is a run id (`RealtimeAuthor.runId`, the root turn id of a hosted or on-device
 * agent turn). Its state comes from lifecycle sources (`attachAgentTurnLifecycle`, the agent
 * feature's document observer). Only a turn reported running is held. Any other — ended,
 * paused, or never reported (a turn another device ran between session polls) — lands once
 * no write of it has been in flight for {@link AGENT_TURN_LANDING_GRACE_MS}, which also
 * absorbs the race between a turn's end event and its last rows on the document socket.
 * With no source attached nothing reports, so each write lands as soon as it is in.
 *
 * A write that arrives after its turn landed (a late row, a resumed turn) joins the turn's
 * step wherever it is on the undo stack, as long as the user has not undone it; otherwise it
 * is a step of its own. The turn is keyed by run id for the document's lifetime, so a
 * reconnect neither lands it nor splits it.
 *
 * When the document is destroyed its open holds are discarded and their timers cleared: the
 * history they would land in is gone, so a write ending after that changes nothing.
 */
export type AgentTurnState = 'running' | 'paused' | 'ended';

/**
 * Who reports a state: `live` events are the turn's own log, in order; a `summary` (a polled
 * session listing) may be stale. A summary sets a turn's state unless the log reported it,
 * or when it says the turn ended (the log can close for good before the end reaches it).
 * Once the log that reported a state is gone ({@link releaseLiveAgentTurn}), summaries decide
 * again, so a turn whose log closed while it ran does not stay held for good.
 */
export type AgentTurnAuthority = 'live' | 'summary';

/** How long a turn that is not running must have no write in flight before it lands. */
export const AGENT_TURN_LANDING_GRACE_MS = 1_000;

type HeldTurn = ReturnType<WorkspaceDoc['undo']['holdAction']>;

interface Turn {
  readonly origin: AgentOrigin;
  /** The hold the turn's current writes go into, until it lands. */
  open: HeldTurn | null;
  /** The last hold that landed an entry: later writes continue it. */
  landed: HeldTurn | null;
  writes: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface KnownState {
  readonly state: AgentTurnState;
  readonly authority: AgentTurnAuthority;
}

interface DocumentTurns {
  readonly doc: WorkspaceDoc;
  readonly states: Map<string, KnownState>;
  readonly turns: Map<string, Turn>;
  sources: number;
  destroyed: boolean;
}

/** Turn states and landed turns kept per document; the oldest go first. */
const LIMIT = 256;

// Live owners keyed weakly by their document: a destroyed document releases its turns.
const byDoc = new WeakMap<WorkspaceDoc, DocumentTurns>();

function turnsOf(doc: WorkspaceDoc): DocumentTurns {
  let turns = byDoc.get(doc);
  if (!turns) {
    const created: DocumentTurns = {
      doc,
      states: new Map(),
      turns: new Map(),
      sources: 0,
      destroyed: false,
    };
    turns = created;
    byDoc.set(doc, created);
    doc.subscribeDestroyed(() => destroy(created));
  }
  return turns;
}

/** The document went away, and its history with it: nothing lands any more. */
function destroy(turns: DocumentTurns): void {
  turns.destroyed = true;
  for (const turn of turns.turns.values()) {
    clearTimer(turn);
    discard(turns, turn);
  }
  turns.turns.clear();
  turns.states.clear();
}

function discard(turns: DocumentTurns, turn: Turn): void {
  const action = turn.open;
  if (!action) return;
  turn.open = null;
  action.discard();
  forgetPreApplySelection(turns.doc, turn.origin);
}

function bound<T>(map: Map<string, T>, keep: (value: T) => boolean): void {
  for (const [key, value] of map) {
    if (map.size <= LIMIT) return;
    if (!keep(value)) map.delete(key);
  }
}

function clearTimer(turn: Turn): void {
  if (turn.timer === null) return;
  clearTimeout(turn.timer);
  turn.timer = null;
}

function land(turns: DocumentTurns, turn: Turn): void {
  clearTimer(turn);
  const action = turn.open;
  if (!action || turns.destroyed) return;
  turn.open = null;
  const landed = action.commit({
    ...(turn.landed ? { continues: turn.landed } : {}),
    keepRedo: true,
  });
  if (landed) turn.landed = action;
  // A new step took its selection when it was added; one that joined an earlier step, or
  // held nothing, never will.
  forgetPreApplySelection(turns.doc, turn.origin);
}

/** Land `runId`'s open hold when it may: now, after the grace, or not yet. */
function settle(turns: DocumentTurns, runId: string): void {
  const turn = turns.turns.get(runId);
  if (turns.destroyed || !turn?.open || turn.writes > 0) return;
  clearTimer(turn);
  if (turns.sources === 0) {
    land(turns, turn);
    return;
  }
  if (turns.states.get(runId)?.state === 'running') return;
  turn.timer = setTimeout(() => {
    turn.timer = null;
    if (turn.writes === 0 && turns.states.get(runId)?.state !== 'running')
      land(turns, turn);
  }, AGENT_TURN_LANDING_GRACE_MS);
}

/**
 * One agent write of run `runId` is about to be applied: apply it under `origin`, and call
 * `end` once all of it is in (a write applied in parts ends after its last part, however
 * it ended — a destroyed document is handled here).
 */
export function beginAgentTurnWrite(
  doc: WorkspaceDoc,
  runId: string,
): { readonly origin: AgentOrigin; end(): void } {
  const turns = turnsOf(doc);
  let turn = turns.turns.get(runId);
  if (!turn) {
    turn = {
      origin: agentOriginFor(doc, runId, 'Agent'),
      open: null,
      landed: null,
      writes: 0,
      timer: null,
    };
    turns.turns.set(runId, turn);
    bound(turns.turns, (other) => other.open !== null);
  }
  const owned = turn;
  if (!owned.open) {
    // Undoing this step restores the selection from before its first write.
    rememberPreApplySelection(doc, owned.origin);
    owned.open = doc.undo.holdAction(owned.origin, { includeExcluded: false });
  }
  clearTimer(owned);
  owned.writes += 1;
  let ended = false;
  return {
    origin: owned.origin,
    end() {
      if (ended) return;
      ended = true;
      owned.writes -= 1;
      settle(turns, runId);
    },
  };
}

/** Report what is known of turn `runId` (see {@link AgentTurnAuthority}). */
export function reportAgentTurn(
  doc: WorkspaceDoc,
  runId: string,
  state: AgentTurnState,
  authority: AgentTurnAuthority,
): void {
  const turns = turnsOf(doc);
  if (turns.destroyed) return;
  const known = turns.states.get(runId);
  if (
    authority === 'summary' &&
    known &&
    (known.state === 'ended' || (known.authority === 'live' && state !== 'ended'))
  )
    return;
  turns.states.delete(runId);
  turns.states.set(runId, { state, authority });
  bound(turns.states, () => false);
  const turn = turns.turns.get(runId);
  if (!turn) return;
  if (state === 'running') clearTimer(turn);
  else settle(turns, runId);
}

/**
 * The live log that reported turn `runId` is gone (disconnected, or no longer observed): what
 * it said stays the turn's state until a summary says otherwise, or the log comes back.
 */
export function releaseLiveAgentTurn(doc: WorkspaceDoc, runId: string): void {
  const turns = byDoc.get(doc);
  const known = turns?.states.get(runId);
  if (!turns || known?.authority !== 'live' || known.state === 'ended') return;
  turns.states.set(runId, { state: known.state, authority: 'summary' });
}

/**
 * Turn `runId` was taken back outside history (its Undo turn landed): its step leaves the
 * user's history, so Cmd+Z never finds it changing nothing and reaches past it.
 */
export function forgetAgentTurn(doc: WorkspaceDoc, runId: string): void {
  const turns = byDoc.get(doc);
  const turn = turns?.turns.get(runId);
  if (!turns || !turn) return;
  if (turn.open && turn.writes === 0) land(turns, turn);
  if (turn.landed) doc.undo.forgetHeld(turn.landed);
  turn.landed = null;
}

/**
 * A source of turn states is observing `doc`: from now on only a turn reported running is
 * held. Releasing the last source lands every turn whose writes are in.
 */
export function attachAgentTurnLifecycle(doc: WorkspaceDoc): () => void {
  const turns = turnsOf(doc);
  turns.sources += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    turns.sources -= 1;
    for (const runId of [...turns.turns.keys()]) settle(turns, runId);
  };
}
