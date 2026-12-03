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
 * session listing) may be stale. A summary sets a turn's state unless the log reported one
 * that is still there, or the turn already ended: a listing polled ahead of the log, saying
 * a running turn ended, waits for the log. Once the log that reported a state is gone
 * ({@link releaseLiveAgentTurn}), summaries decide again, so a turn whose log closed while it
 * ran (before its end reached it) does not stay held for good.
 */
export type AgentTurnAuthority = 'live' | 'summary';

/** How long a turn that is not running must have no write in flight before it lands. */
export const AGENT_TURN_LANDING_GRACE_MS = 1_000;

type HeldTurn = ReturnType<WorkspaceDoc['undo']['holdAction']>;

interface Turn {
  readonly origin: AgentOrigin;
  /** The hold the turn's current writes go into, until it lands. */
  open: HeldTurn | null;
  /**
   * The holds that landed the turn's steps, one per step still in history (the user undid
   * an earlier step before a later write came, so it got a step of its own); the last one
   * is the step later writes continue.
   */
  readonly landings: HeldTurn[];
  /** Taken back outside history (Undo turn): whatever of it lands is forgotten too. */
  forgotten: boolean;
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
  /** Turns taken back before any write of theirs arrived (a replayed log). */
  readonly forgotten: Set<string>;
  sources: number;
  destroyed: boolean;
}

/**
 * Turn states and landed turns kept per document; the oldest go first. A turn still holding
 * writes, or with a step still in history, is kept past it: forgetting it must reach those
 * steps. Those are bounded by the open holds and by history's own depth.
 */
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
      forgotten: new Set(),
      sources: 0,
      destroyed: false,
    };
    turns = created;
    byDoc.set(doc, created);
    // A document already going away has no history to hold in, and will not notify.
    if (doc.isDestroyed) created.destroyed = true;
    else doc.subscribeDestroyed(() => destroy(created));
  }
  return turns;
}

/**
 * The document went away, and its history with it: nothing lands any more. This runs from
 * the store's own destroy, after history and its recorder were torn down, so discarding
 * only drops bookkeeping (a retention released then is a no-op).
 */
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

function bound<T>(map: Map<string, T>): void {
  for (const key of map.keys()) {
    if (map.size <= LIMIT) return;
    map.delete(key);
  }
}

function noteForgotten(turns: DocumentTurns, runId: string): void {
  turns.forgotten.add(runId);
  for (const oldest of turns.forgotten) {
    if (turns.forgotten.size <= LIMIT) break;
    turns.forgotten.delete(oldest);
  }
}

/** Drop the oldest turns past {@link LIMIT} that hold nothing and have no step in history. */
function boundTurns(turns: DocumentTurns): void {
  const undo = turns.doc.undo;
  for (const [runId, turn] of turns.turns) {
    if (turns.turns.size <= LIMIT) return;
    if (turn.open || turn.landings.some((held) => undo.heldEntry(held) !== undefined))
      continue;
    turns.turns.delete(runId);
    // A taken-back turn stays taken back: a late write of it is still forgotten.
    if (turn.forgotten) noteForgotten(turns, runId);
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
  if (!action || turns.destroyed || turns.doc.isDestroyed) return;
  turn.open = null;
  const last = turn.landings.at(-1);
  const landed = action.commit({
    ...(last ? { continues: last } : {}),
    keepRedo: true,
  });
  if (landed && turn.forgotten) turns.doc.undo.forgetHeld(action);
  else if (landed) {
    const undo = turns.doc.undo;
    const entry = undo.heldEntry(action);
    // One that joined the last step is that step; steps that left history are let go.
    if (!last || undo.heldEntry(last) !== entry) {
      turn.landings.splice(
        0,
        turn.landings.length,
        ...turn.landings.filter((held) => undo.heldEntry(held) !== undefined),
        action,
      );
    }
  }
  // A new step took its selection when it was added; one that joined an earlier step, or
  // held nothing, never will.
  forgetPreApplySelection(turns.doc, turn.origin);
}

function turnOf(turns: DocumentTurns, runId: string): Turn {
  let turn = turns.turns.get(runId);
  if (!turn) {
    turn = {
      origin: agentOriginFor(turns.doc, runId, 'Agent'),
      open: null,
      landings: [],
      forgotten: turns.forgotten.delete(runId),
      writes: 0,
      timer: null,
    };
    turns.turns.set(runId, turn);
    boundTurns(turns);
  }
  return turn;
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
  // Nothing is held in a document going away: the write goes in as it is.
  if (turns.destroyed || doc.isDestroyed)
    return { origin: { kind: 'agent', runId, label: 'Agent', host: doc }, end() {} };
  const owned = turnOf(turns, runId);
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

/**
 * Report what is known of turn `runId` (see {@link AgentTurnAuthority}). Answers the turn's
 * state once the report is taken or refused: a refused summary leaves the state it had, which
 * a caller tracking unended turns must keep tracking (null for a document going away).
 */
export function reportAgentTurn(
  doc: WorkspaceDoc,
  runId: string,
  state: AgentTurnState,
  authority: AgentTurnAuthority,
): AgentTurnState | null {
  const turns = turnsOf(doc);
  if (turns.destroyed) return null;
  const known = turns.states.get(runId);
  // The log decides while it is there (a listing can be older than what it reported);
  // once it is gone, the newest listing does.
  if (authority === 'summary' && known && (known.state === 'ended' || known.authority === 'live'))
    return known.state;
  turns.states.delete(runId);
  turns.states.set(runId, { state, authority });
  bound(turns.states);
  const turn = turns.turns.get(runId);
  if (turn) {
    if (state === 'running') clearTimer(turn);
    else settle(turns, runId);
  }
  return state;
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
 * Turn `runId` was taken back outside history (its Undo turn landed): every step of it leaves
 * the user's history, undone ones included (redo must not bring its values back), so Cmd+Z
 * never finds it changing nothing and reaches past it. Its writes still in flight, or
 * arriving later, are forgotten as they land rather than becoming a step of their own.
 *
 * This runs when the Undo turn is known to have landed (its answer, or `turn.undone` in the
 * log), which may be before this client has the update carrying its compensation: neither
 * names that update. A Cmd+Z made in that window is concurrent with the compensation where
 * both write the same property, and the document settles it as any concurrent pair.
 */
export function forgetAgentTurn(doc: WorkspaceDoc, runId: string): void {
  const turns = byDoc.get(doc);
  if (!turns || turns.destroyed || doc.isDestroyed) return;
  const turn = turns.turns.get(runId);
  if (!turn) {
    // Known before any of its writes arrive (a replayed log): none of them lands.
    noteForgotten(turns, runId);
    return;
  }
  turn.forgotten = true;
  for (const held of turn.landings.splice(0)) doc.undo.forgetHeld(held);
  // Writes still in flight land when they are in, and are forgotten then.
  if (turn.open && turn.writes === 0) land(turns, turn);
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
