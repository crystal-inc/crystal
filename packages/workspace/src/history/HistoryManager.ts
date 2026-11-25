/**
 * Document history that does not depend on how the document is stored. It
 * performs undo, redo and atomic rollback for `Undo` (see `../undo/Undo.ts`).
 *
 * An entry is one user action: its label and origin, free-form `meta` for
 * view sidecars (selection, caret), the store's own record of what changed
 * (ordered {@link HistoryStep}s — properties, entity lifecycle, text-body
 * changes), and reversible effects outside the document (local history
 * effects, late amendments).
 *
 * Undo inverts an entry's steps newest first, each only where the store still
 * holds what that step left behind; everything another writer has since
 * changed is left alone ("theirs wins", as merge3 and the server's agent undo
 * do). The writes undo makes are recorded by the store like any other and
 * become the redo entry, so redo is the same operation in the other direction.
 * An entry whose steps no longer change anything is dropped and the next one
 * undone instead, so a single undo always does something when it can.
 *
 * Grouping: consecutive tracked writes within {@link CAPTURE_TIMEOUT} of each
 * other share an entry unless {@link stopCapturing} closed it; inside an open
 * atomic action the action's own writes (its origin and the document's, see
 * {@link HistoryManager.beginScope}) join its entry however long it runs (only
 * `stopCapturing` splits it), while other writers keep the capture window
 * among their own writes and never join the action's entry; an
 * atomic action detaches the redo branch until its outcome is known; the undo
 * stack keeps {@link HISTORY_LIMIT} entries.
 *
 * Rollback of a failed atomic action inverts the steps of the entries it
 * wrote, as undo does, with one more rule: an entity the action created is
 * not removed while another writer's content written during the action
 * survives inside it — the remote node on a page the action added, the text a
 * peer typed into a body it created. What the action itself wrote in there
 * still goes. Foreign writes are observed only while an action is open
 * ({@link recordForeign}); they also re-base the action's steps, so a key a
 * peer wrote during the action is rolled back to the peer's value, never past
 * it. Another tracked writer's entries (typing) are left in place, and the
 * action's steps roll back to that writer's values in the same way.
 *
 * Retention: a batch may carry store resources kept alive for a later undo
 * (removed content). They follow the action — an undone entry hands them to
 * its redo counterpart — and are released when it leaves history: trimmed
 * from the bottom of the stack or cleared. An entry discarded from the top
 * (redo invalidated, rolled back, found dead) hands them to the newest
 * remaining undo entry instead, because an OLDER entry may still name an
 * incarnation the store reaches through them; that entry outlives every
 * older one.
 */

import {
  ABSENT,
  UNRESOLVED,
  entityPathKey,
  historyValuesEqual,
  type HistoryBatch,
  type EntityInstance,
  type HistoryEntityPath,
  type HistoryRetention,
  type HistoryStep,
  type HistoryTarget,
  type InstanceRestore,
  type TextChange,
  type TextChangeMerger,
} from '@repo/engine/history';

export const HISTORY_LIMIT = 100;
export const CAPTURE_TIMEOUT = 500;

/** A reversible change to state outside the document, carried by an entry. */
export interface HistoryEffect {
  readonly apply: () => void;
  readonly revert: () => void;
}

export interface HistoryEntry {
  readonly id: number;
  label: string | undefined;
  /** The labelled origin the entry was written under, when there was one. */
  origin: unknown;
  readonly meta: Map<string, unknown>;
  readonly steps: readonly HistoryStep[];
  /** Shared with the entry's undo/redo counterparts, as the effects follow
   * the action rather than one direction of it. */
  readonly effects: HistoryEffect[];
}

interface MutableEntry extends HistoryEntry {
  readonly steps: HistoryStep[];
  effects: HistoryEffect[];
  /** Step identity → index in `steps`, for merging coalesced writes. */
  readonly index: Map<string, number>;
  /** Holds only effects: popping it always counts as a change. */
  localOnly: boolean;
  /** Store resources this entry's lineage keeps alive. */
  retained: HistoryRetention[];
  /** Step index → the value a rollback restores instead of `before`: what
   * another tracked writer stored under the action's write. */
  rollbackBefore?: Map<number, unknown>;
}

type ForeignRecord =
  | {
      readonly kind: 'property';
      readonly entity: HistoryEntityPath;
      readonly key: string;
      after: unknown;
    }
  | {
      readonly kind: 'lifecycle';
      readonly entity: HistoryEntityPath;
      after: EntityInstance | null;
    }
  | {
      readonly kind: 'text';
      readonly entity: HistoryEntityPath;
      readonly change: TextChange;
    };

/** Writes by other writers seen while one atomic action was open. */
interface ForeignWrites {
  /** Step identity → its folded record (last write wins). */
  readonly records: Map<string, ForeignRecord>;
  /** Entity path prefix → records at or below it. */
  readonly byPrefix: Map<string, ForeignRecord[]>;
}

export interface HistoryScope {
  readonly label: string | undefined;
  readonly origin: unknown;
  readonly baselineUndoLength: number;
  /** Origins whose writes are the action's own: its origin and the host's. */
  readonly members: ReadonlySet<unknown>;
  /** The entry the action writes into, once it has one. */
  entry: MutableEntry | null;
  /** Every entry the action opened (stopCapturing can split it). */
  readonly entries: Set<MutableEntry>;
  /** When another tracked writer last wrote during the action. */
  otherLastChange: number;
  /** Another writer's entry → its step keys whose `before` the action wrote. */
  overAction?: Map<MutableEntry, Set<string>>;
  readonly detachedRedo: MutableEntry[];
  settled: boolean;
  /** Entities the action created: foreign writes matter to rollback only
   * at or below one of them. */
  readonly created: Set<string>;
  readonly foreign: ForeignWrites;
}

export type HistoryEvent = {
  readonly entry: HistoryEntry;
  readonly origin: unknown;
  readonly type: 'undo' | 'redo';
};

type HistoryListener = (event: HistoryEvent) => void;

export interface HistoryManagerOptions {
  readonly mergeText: TextChangeMerger;
  readonly now?: () => number;
  readonly captureTimeout?: number;
  readonly limit?: number;
}

/** How one inversion treats what it finds (undo / redo vs rollback). */
interface InvertRules {
  /** Keep an entity the steps created when foreign content lives in it. */
  readonly keeps?: (entity: HistoryEntityPath) => boolean;
}

let nextEntryId = 0;

function labelOf(origin: unknown): string | undefined {
  if (!origin || typeof origin !== 'object') return undefined;
  const label = (origin as { label?: unknown }).label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}

function stepKey(step: HistoryStep): string {
  const entity = entityPathKey(step.entity);
  return step.kind === 'property'
    ? `p\u0002${entity}\u0002${step.key}`
    : `${step.kind === 'lifecycle' ? 'l' : 't'}\u0002${entity}`;
}

function releaseAll(retained: readonly HistoryRetention[]): void {
  for (const retention of retained) retention.release();
}

/** Where a continued action's entry went. */
interface ContinuationState {
  readonly origin: unknown;
  /** `detached`: trimmed or cleared from history, never undone. */
  fate: 'live' | 'undone' | 'detached';
}

/** See {@link HistoryManager.openContinuation}. */
export interface HistoryContinuation {
  /** Hold one transaction's steps for the action. */
  record(batch: HistoryBatch): void;
  /** Whether the action's entry is still undoable, so a commit would land. */
  isLive(): boolean;
  /**
   * Whether the user undid the action (and has not redone it). An action
   * that left history by trimming or clearing is not undone: it keeps
   * running, and its continuation simply no longer joins an entry.
   */
  undone(): boolean;
  /**
   * Join the held steps to the action's entry. False when the entry is no
   * longer undoable: nothing joined. Undone, what the continuation wrote is
   * the caller's to take back; trimmed or cleared, it simply stands.
   */
  commit(): boolean;
  /** Drop the held steps without joining them. */
  discard(): void;
}

/** See {@link HistoryManager.holdAction}. */
export interface HeldHistoryAction {
  /** Hold one transaction's steps for the action. */
  record(batch: HistoryBatch): void;
  /** Land the held steps as one new undo entry; false when there were none. */
  commit(): boolean;
  /** Drop the held steps: what was written stands outside history. */
  discard(): void;
}

export class HistoryManager {
  /** Origin of every store transaction this manager writes. */
  readonly origin: object = Object.freeze({ kind: 'history' });
  private undoStack: MutableEntry[] = [];
  private redoStack: MutableEntry[] = [];
  private lastChange = 0;
  private scope: HistoryScope | null = null;
  private readonly continuations = new Set<ContinuationState>();
  /** Collects the store's record of the writes an undo/redo is making. */
  private counterpart: MutableEntry | null = null;
  private readonly listeners = {
    added: new Set<HistoryListener>(),
    popped: new Set<HistoryListener>(),
  };
  private readonly mergeText: TextChangeMerger;
  private readonly now: () => number;
  private readonly captureTimeout: number;
  private readonly limit: number;

  constructor(options: HistoryManagerOptions) {
    this.mergeText = options.mergeText;
    this.now = options.now ?? (() => Date.now());
    this.captureTimeout = options.captureTimeout ?? CAPTURE_TIMEOUT;
    this.limit = options.limit ?? HISTORY_LIMIT;
  }

  // --- recording ---------------------------------------------------------

  /**
   * Record one tracked (undoable) store transaction. Returns whether it
   * opened a new entry (`true`) or joined the open one.
   */
  recordTracked(batch: HistoryBatch): boolean {
    this.clearRedo();
    const now = this.now();
    const top = this.undoStack[this.undoStack.length - 1];
    let added = false;
    // An open atomic action owns its own writes however long it runs: they
    // join its entry, never another writer's (typing in a text editor keeps
    // the capture window). Only explicit capture boundaries split it.
    const scope = this.scope;
    const member = scope !== null && this.isActionWrite(scope, batch.origin);
    const actionEntry = member ? this.liveActionEntry(scope) : null;
    // Another writer coalesces only with its own entry, timed by its own
    // writes: never with the action's.
    const last = scope && !member ? scope.otherLastChange : this.lastChange;
    const target =
      this.lastChange > 0
        ? member
          ? actionEntry
          : top &&
              last > 0 &&
              now - last < this.captureTimeout &&
              !scope?.entries.has(top)
            ? top
            : null
        : null;
    let dest: MutableEntry;
    if (target) {
      dest = target;
      this.appendSteps(target, batch.steps);
      if (batch.retention) target.retained.push(batch.retention);
      target.localOnly = false;
    } else {
      const entry = (dest = this.createEntry(batch.origin));
      this.appendSteps(entry, batch.steps);
      if (batch.retention) entry.retained.push(batch.retention);
      this.undoStack.push(entry);
      if (member) {
        scope.entry = entry;
        scope.entries.add(entry);
      }
      added = true;
      this.emit('added', { entry, origin: batch.origin, type: 'undo' });
    }
    this.lastChange = now;
    if (scope && !member) {
      scope.otherLastChange = now;
      this.noteOtherWriter(scope, dest, batch.steps);
    } else if (scope) {
      this.reachUnderOthers(scope, dest, batch.steps);
      for (const step of batch.steps)
        if (step.kind === 'lifecycle' && step.after !== null)
          scope.created.add(entityPathKey(step.entity));
    }
    this.trim();
    return added;
  }

  /** Record a transaction this manager wrote (an undo/redo or a rollback). */
  recordHistory(batch: HistoryBatch): void {
    const counterpart = this.counterpart;
    if (!counterpart) {
      // A rollback's own writes are never undone again.
      batch.retention?.release();
      return;
    }
    this.appendSteps(counterpart, batch.steps);
    if (batch.retention) counterpart.retained.push(batch.retention);
  }

  /**
   * Record another writer's transaction (a peer, the server). Only consulted
   * while an atomic action is open: it re-bases the action's steps on what
   * the writer stored, and remembers what it wrote so a rollback keeps it.
   */
  recordForeign(batch: HistoryBatch): void {
    batch.retention?.release();
    this.observeForeign(batch.steps);
  }

  private observeForeign(steps: readonly HistoryStep[]): void {
    const scope = this.scope;
    if (!scope) return;
    for (const step of steps) {
      const key = stepKey(step);
      if (step.kind === 'property') {
        for (
          let index = scope.baselineUndoLength;
          index < this.undoStack.length;
          index += 1
        ) {
          const entry = this.undoStack[index]!;
          const at = entry.index.get(key);
          if (at === undefined) continue;
          const local = entry.steps[at]!;
          if (local.kind === 'property')
            entry.steps[at] = { ...local, before: step.after };
          entry.rollbackBefore?.delete(at);
        }
      }
      this.rememberForeign(scope, step);
    }
  }

  /**
   * Another tracked writer (typing) wrote during the action. Its entry is
   * its own, so undo takes it back on its own; a rollback of the action
   * must still leave what it wrote: the action's steps over the same keys
   * roll back to its value, and what it wrote keeps entities alive.
   */
  private noteOtherWriter(
    scope: HistoryScope,
    own: MutableEntry,
    steps: readonly HistoryStep[],
  ): void {
    for (const step of steps) {
      this.rememberForeign(scope, step);
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      let overwritesAction = false;
      for (const entry of scope.entries) {
        const at = entry.index.get(key);
        if (at === undefined) continue;
        const action = entry.steps[at]!;
        if (
          action.kind === 'property' &&
          historyValuesEqual(action.after, step.before)
        )
          overwritesAction = true;
        (entry.rollbackBefore ??= new Map()).set(at, step.after);
      }
      if (!overwritesAction) continue;
      // The writer's step over a value the action wrote starts at that
      // value, also when it coalesced into an earlier write of the same
      // run: undoing it alone must not reach back past the action.
      const at = own.index.get(key)!;
      const merged = own.steps[at]!;
      if (merged !== step && merged.kind === 'property')
        own.steps[at] = { ...merged, before: step.before };
      // Once the action is rolled back, undoing the writer restores what
      // the action replaced, not the action's value.
      const overAction = (scope.overAction ??= new Map());
      let keys = overAction.get(own);
      if (!keys) overAction.set(own, (keys = new Set()));
      keys.add(key);
    }
  }

  /**
   * The action wrote over a value another writer's entry above the action's
   * produced (the action's entry is older, its write newer). That entry is
   * undone first and finds its value gone, so undoing the action restores
   * what was there before that writer; a rollback, which leaves the writer's
   * entry, still restores the writer's value.
   */
  private reachUnderOthers(
    scope: HistoryScope,
    own: MutableEntry,
    steps: readonly HistoryStep[],
  ): void {
    const from = this.undoStack.lastIndexOf(own) + 1;
    if (from === 0 || from === this.undoStack.length) return;
    for (const step of steps) {
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      const at = own.index.get(key)!;
      if (own.steps[at] !== step) continue;
      let lowest: HistoryStep | undefined;
      let newest: HistoryStep | undefined;
      for (let index = from; index < this.undoStack.length; index += 1) {
        const entry = this.undoStack[index]!;
        if (scope.entries.has(entry)) continue;
        const other = entry.index.get(key);
        if (other === undefined) continue;
        lowest ??= entry.steps[other];
        newest = entry.steps[other];
      }
      if (
        lowest?.kind !== 'property' ||
        newest?.kind !== 'property' ||
        !historyValuesEqual(newest.after, step.before)
      )
        continue;
      own.steps[at] = { ...step, before: lowest.before };
      (own.rollbackBefore ??= new Map()).set(at, step.before);
    }
  }

  private rememberForeign(scope: HistoryScope, step: HistoryStep): void {
    const under = this.createdPrefixes(scope, step.entity);
    if (under.length === 0) return;
    const { records, byPrefix } = scope.foreign;
    const key = stepKey(step);
    const known = records.get(key);
    if (known) {
      if (known.kind === 'property' && step.kind === 'property')
        known.after = step.after;
      else if (known.kind === 'lifecycle' && step.kind === 'lifecycle')
        known.after = step.after;
      else if (step.kind === 'text')
        this.indexForeign(byPrefix, under, {
          kind: 'text',
          entity: step.entity,
          change: step.change,
        });
      return;
    }
    const record: ForeignRecord =
      step.kind === 'property'
        ? {
            kind: 'property',
            entity: step.entity,
            key: step.key,
            after: step.after,
          }
        : step.kind === 'lifecycle'
          ? { kind: 'lifecycle', entity: step.entity, after: step.after }
          : { kind: 'text', entity: step.entity, change: step.change };
    records.set(key, record);
    this.indexForeign(byPrefix, under, record);
  }

  /** Keys of the action's created entities at or above `entity`. */
  private createdPrefixes(
    scope: HistoryScope,
    entity: HistoryEntityPath,
  ): string[] {
    const found: string[] = [];
    if (scope.created.size === 0) return found;
    for (let length = 1; length <= entity.length; length += 1) {
      const prefix = entityPathKey(entity.slice(0, length));
      if (scope.created.has(prefix)) found.push(prefix);
    }
    return found;
  }

  /** Rollback asks only about created entities, so index under those. */
  private indexForeign(
    byPrefix: Map<string, ForeignRecord[]>,
    prefixes: readonly string[],
    record: ForeignRecord,
  ): void {
    for (const prefix of prefixes) {
      let list = byPrefix.get(prefix);
      if (!list) byPrefix.set(prefix, (list = []));
      list.push(record);
    }
  }

  /** Close the open entry: the next tracked write starts a new one. */
  stopCapturing(): void {
    this.lastChange = 0;
    if (this.scope) this.scope.otherLastChange = 0;
  }

  /**
   * Attach an already-applied change outside the document to history. Joins
   * the entry a tracked write made now would join; otherwise opens an entry
   * of its own (which a following write in the capture window then joins).
   */
  recordLocalEffect(effect: HistoryEffect, origin: unknown): boolean {
    const now = this.now();
    const scope = this.scope;
    const top = this.undoStack[this.undoStack.length - 1];
    const joins = scope
      ? this.liveActionEntry(scope)
      : top &&
          this.lastChange > 0 &&
          now - this.lastChange < this.captureTimeout
        ? top
        : null;
    if (joins) {
      joins.effects.push(effect);
      return false;
    }
    if (!scope) this.clearRedo();
    const entry = this.createEntry(origin, scope !== null);
    if (scope) {
      scope.entry = entry;
      scope.entries.add(entry);
    }
    entry.localOnly = true;
    entry.effects.push(effect);
    this.undoStack.push(entry);
    this.lastChange = now;
    this.emit('added', { entry, origin, type: 'undo' });
    this.trim();
    return true;
  }

  /** Attach a late, already-applied amendment to the entry `origin` wrote. */
  amend(origin: unknown, amendment: HistoryEffect): boolean {
    const matches = this.undoStack.filter((entry) => entry.origin === origin);
    if (matches.length !== 1) return false;
    matches[0]!.effects.push(amendment);
    return true;
  }

  /**
   * Writes an action makes after it closed, as work it carries on in the
   * background. They are held aside and joined to the action's entry by
   * `commit`, so one undo takes the action and its continuation back
   * together; actions landing meanwhile keep entries of their own.
   */
  openContinuation(origin: unknown): HistoryContinuation {
    const steps: HistoryStep[] = [];
    const retained: HistoryRetention[] = [];
    const ofOrigin = (stack: readonly MutableEntry[]) =>
      stack.some((each) => each.origin === origin);
    const state: ContinuationState = {
      origin,
      fate: ofOrigin(this.undoStack)
        ? 'live'
        : ofOrigin(this.redoStack)
          ? 'undone'
          : 'detached',
    };
    this.continuations.add(state);
    let open = true;
    const close = () => {
      open = false;
      this.continuations.delete(state);
    };
    const entry = () => {
      if (state.fate !== 'live') return null;
      const matches = this.undoStack.filter((each) => each.origin === origin);
      return matches.length === 1 ? matches[0]! : null;
    };
    return {
      record: (batch) => {
        if (!open) {
          batch.retention?.release();
          return;
        }
        // An action open meanwhile sees these writes as another writer's.
        this.observeForeign(batch.steps);
        steps.push(...batch.steps);
        if (batch.retention) retained.push(batch.retention);
      },
      isLive: () => open && entry() !== null,
      undone: () => state.fate === 'undone',
      commit: () => {
        if (!open) return false;
        close();
        const target = entry();
        if (!target) {
          releaseAll(retained);
          return false;
        }
        this.appendSteps(target, steps);
        target.retained.push(...retained);
        if (steps.length > 0) target.localOnly = false;
        return true;
      },
      discard: () => {
        if (!open) return;
        close();
        releaseAll(retained);
      },
    };
  }

  /**
   * An action written over time in the background that enters history only
   * when it lands: its writes are held aside (an action open meanwhile sees
   * them as another writer's), and `commit` pushes them as one entry on top
   * of the stack, as if the whole action were made at that moment.
   */
  holdAction(origin: unknown): HeldHistoryAction {
    const steps: HistoryStep[] = [];
    const retained: HistoryRetention[] = [];
    let open = true;
    return {
      record: (batch) => {
        if (!open) {
          batch.retention?.release();
          return;
        }
        this.observeForeign(batch.steps);
        steps.push(...batch.steps);
        if (batch.retention) retained.push(batch.retention);
      },
      commit: () => {
        if (!open) return false;
        open = false;
        if (steps.length === 0) {
          releaseAll(retained);
          return false;
        }
        this.clearRedo();
        const entry = this.createEntry(origin, false);
        this.appendSteps(entry, steps);
        entry.retained.push(...retained);
        this.undoStack.push(entry);
        // Closed: the next write starts an entry of its own.
        if (this.scope) this.scope.otherLastChange = 0;
        else this.lastChange = 0;
        this.emit('added', { entry, origin, type: 'undo' });
        this.trim();
        return true;
      },
      discard: () => {
        if (!open) return;
        open = false;
        releaseAll(retained);
      },
    };
  }

  /** An entry with `origin` left the undo stack: `undone` by an undo,
   * `detached` by trimming or clearing; `live` when redo brings it back. */
  private noteContinuationFate(
    origin: unknown,
    fate: ContinuationState['fate'],
  ): void {
    for (const state of this.continuations)
      if (state.origin === origin && state.fate !== 'detached')
        state.fate = fate;
  }

  // --- atomic actions ----------------------------------------------------

  /** Detach redo for one atomic action until it commits or rolls back. */
  beginScope(
    label: string | undefined,
    origin: unknown,
    /** Further origins writing for the action (the document's graphs). */
    members: readonly unknown[] = [],
  ): HistoryScope {
    const scope: HistoryScope = {
      label,
      origin,
      baselineUndoLength: this.undoStack.length,
      members: new Set([origin, ...members]),
      entry: null,
      entries: new Set(),
      otherLastChange: 0,
      detachedRedo: this.redoStack.splice(0),
      settled: false,
      created: new Set(),
      foreign: { records: new Map(), byPrefix: new Map() },
    };
    this.scope = scope;
    return scope;
  }

  /** A committed action invalidates the detached redo branch. */
  commitScope(scope: HistoryScope): void {
    this.settle(scope);
    this.forgetRollback(scope);
    // Anything that left redo while the action ran is gone for good.
    this.discard(this.redoStack.splice(0));
    this.discard(scope.detachedRedo);
    this.trim();
  }

  /**
   * Roll a failed action back: invert the steps of every entry it wrote
   * (newest first, theirs wins, foreign content kept — see the module
   * comment), revert their effects, drop the entries and restore the
   * detached redo branch. Entries other tracked writers opened meanwhile
   * stay, and then invalidate that branch instead. `popped` is emitted for
   * each dropped entry, as for an undo.
   * Throws the first effect failure after everything has run.
   */
  rollbackScope(scope: HistoryScope, target: HistoryTarget | null): void {
    this.settle(scope);
    const above = this.undoStack.splice(scope.baselineUndoLength);
    const entries = above.filter((entry) => scope.entries.has(entry));
    const others = above.filter((entry) => !scope.entries.has(entry));
    this.undoStack.push(...others);
    let firstFailure: { error: unknown } | null = null;
    try {
      if (target && entries.length > 0) {
        const steps = entries.flatMap((entry) =>
          entry.steps.map((step, at) => {
            const rollbackBefore = entry.rollbackBefore;
            return step.kind === 'property' && rollbackBefore?.has(at)
              ? { ...step, before: rollbackBefore.get(at) }
              : step;
          }),
        );
        this.rebaseOverAction(scope, entries);
        this.invertSteps(steps, target, {
          keeps: (entity) => this.foreignContentLives(scope, entity, target),
        });
      }
    } finally {
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index]!;
        const effectFailure = this.runEffects(entry.effects, 'undo');
        firstFailure ??= effectFailure;
        this.emit('popped', { entry, origin: this, type: 'undo' });
      }
      this.discard(this.redoStack.splice(0));
      // Another writer's entries stay: redo no longer follows the state,
      // so it is invalidated as a commit would.
      if (others.length > 0) this.discard(scope.detachedRedo);
      else this.redoStack = [...scope.detachedRedo];
      this.discard(entries);
      this.forgetRollback(scope);
      this.lastChange = 0;
      this.trim();
    }
    if (firstFailure) throw firstFailure.error;
  }

  /** Another writer's steps over the action's values now stand over what
   * the action replaced (its oldest step's `before`). */
  private rebaseOverAction(
    scope: HistoryScope,
    entries: readonly MutableEntry[],
  ): void {
    for (const [own, keys] of scope.overAction ?? []) {
      for (const key of keys) {
        const action = entries.find((entry) => entry.index.has(key));
        const at = own.index.get(key);
        if (!action || at === undefined) continue;
        const original = action.steps[action.index.get(key)!]!;
        const step = own.steps[at]!;
        if (original.kind === 'property' && step.kind === 'property')
          own.steps[at] = { ...step, before: original.before };
      }
    }
  }

  /** Is `entry` one the open atomic action wrote? */
  isActionEntry(entry: HistoryEntry): boolean {
    return this.scope?.entries.has(entry as MutableEntry) ?? false;
  }

  get activeScope(): HistoryScope | null {
    return this.scope;
  }

  /** Rollback values serve only the open action; a settled one drops them. */
  private forgetRollback(scope: HistoryScope): void {
    for (const entry of scope.entries) delete entry.rollbackBefore;
    scope.overAction = undefined;
  }

  private settle(scope: HistoryScope): void {
    if (scope.settled) throw new Error('History scope is already settled');
    scope.settled = true;
    if (this.scope === scope) this.scope = null;
  }

  /** Does content another writer wrote during the action live at or below
   * `entity`? */
  private foreignContentLives(
    scope: HistoryScope,
    entity: HistoryEntityPath,
    target: HistoryTarget,
  ): boolean {
    const records = scope.foreign.byPrefix.get(entityPathKey(entity));
    if (!records) return false;
    for (const record of records) {
      if (record.kind === 'property') {
        if (record.after === ABSENT) continue;
        const current = target.readProperty(record.entity, record.key);
        if (current !== UNRESOLVED && historyValuesEqual(current, record.after))
          return true;
      } else if (record.kind === 'lifecycle') {
        if (record.after === null) continue;
        const current = target.currentInstance(record.entity);
        if (
          current !== UNRESOLVED &&
          current !== null &&
          target.sameInstance(current, record.after)
        )
          return true;
      } else if (target.textChangeIsLive(record.entity, record.change)) {
        return true;
      }
    }
    return false;
  }

  // --- undo / redo -------------------------------------------------------

  /** Undo the newest entry that still changes something. */
  undo(target: HistoryTarget): HistoryEntry | null {
    return this.pop('undo', target);
  }

  redo(target: HistoryTarget): HistoryEntry | null {
    return this.pop('redo', target);
  }

  private pop(
    kind: 'undo' | 'redo',
    target: HistoryTarget,
  ): HistoryEntry | null {
    const from = kind === 'undo' ? this.undoStack : this.redoStack;
    const to = kind === 'undo' ? this.redoStack : this.undoStack;
    const dead: MutableEntry[] = [];
    try {
      while (from.length > 0) {
        const entry = from.pop()!;
        const counterpart = this.createEntry(entry.origin);
        counterpart.label = entry.label;
        counterpart.origin = entry.origin;
        counterpart.effects = entry.effects;
        this.counterpart = counterpart;
        let performed: boolean;
        try {
          performed = this.invertSteps(entry.steps, target, {});
        } catch (error) {
          // The entry is consumed either way; what it wrote stays recorded.
          counterpart.retained.unshift(...entry.retained);
          dead.push(counterpart);
          if (kind === 'undo')
            this.noteContinuationFate(entry.origin, 'detached');
          throw error;
        } finally {
          this.counterpart = null;
        }
        if (!entry.localOnly && !performed) {
          dead.push(entry, counterpart);
          // Skipped, not undone: it left history like a trimmed entry.
          if (kind === 'undo')
            this.noteContinuationFate(entry.origin, 'detached');
          continue;
        }
        counterpart.localOnly = entry.localOnly;
        counterpart.retained.unshift(...entry.retained);
        to.push(counterpart);
        if (kind === 'undo') {
          this.lastChange = 0;
          this.noteContinuationFate(entry.origin, 'undone');
        } else this.noteContinuationFate(counterpart.origin, 'live');
        this.emit('added', {
          entry: counterpart,
          origin: this,
          type: kind === 'undo' ? 'redo' : 'undo',
        });
        this.trim();
        const failure = this.runEffects(entry.effects, kind);
        this.emit('popped', { entry, origin: this, type: kind });
        if (failure) throw failure.error;
        return entry;
      }
      return null;
    } finally {
      this.discard(dead);
    }
  }

  /**
   * Invert `steps`, newest first, each only where the store still holds what
   * that step left. Restores are batched — a whole deleted subtree comes back
   * in one store operation — and flushed before any step that reads below a
   * pending restore, and before any check of foreign content.
   */
  private invertSteps(
    steps: readonly HistoryStep[],
    target: HistoryTarget,
    rules: InvertRules,
  ): boolean {
    let performed = false;
    target.transact(this.origin, () => {
      const pending: InstanceRestore[] = [];
      const pendingKeys = new Set<string>();
      const flush = () => {
        if (pending.length === 0) return;
        if (target.restoreInstances(pending)) performed = true;
        pending.length = 0;
        pendingKeys.clear();
      };
      // An entity is below a pending restore when one of its own path
      // prefixes is pending: O(depth), not O(pending).
      const underPending = (entity: HistoryEntityPath) => {
        if (pendingKeys.size === 0) return false;
        for (let length = 1; length <= entity.length; length += 1)
          if (pendingKeys.has(entityPathKey(entity.slice(0, length))))
            return true;
        return false;
      };
      for (let index = steps.length - 1; index >= 0; index -= 1) {
        const step = steps[index]!;
        if (underPending(step.entity)) flush();
        if (step.kind === 'property') {
          const current = target.readProperty(step.entity, step.key);
          if (
            current === UNRESOLVED ||
            !historyValuesEqual(current, step.after)
          )
            continue;
          target.writeProperty(step.entity, step.key, step.before);
          performed = true;
        } else if (step.kind === 'lifecycle') {
          if (step.before === null && step.after === null) continue;
          const current = target.currentInstance(step.entity);
          if (current === UNRESOLVED) continue;
          const holds =
            step.after === null
              ? current === null
              : current !== null && target.sameInstance(current, step.after);
          if (!holds) continue;
          if (step.after !== null) {
            if (rules.keeps) {
              flush();
              if (rules.keeps(step.entity)) continue;
            }
            target.removeInstance(step.entity);
            performed = true;
          }
          if (step.before !== null) {
            pending.push({ entity: step.entity, instance: step.before });
            pendingKeys.add(entityPathKey(step.entity));
          }
        } else {
          flush();
          if (target.revertText(step.entity, step.change)) performed = true;
        }
      }
      flush();
    });
    return performed;
  }

  private runEffects(
    effects: readonly HistoryEffect[],
    kind: 'undo' | 'redo',
  ): { error: unknown } | null {
    let failure: { error: unknown } | null = null;
    const ordered = kind === 'undo' ? [...effects].reverse() : effects;
    for (const effect of ordered) {
      try {
        if (kind === 'undo') effect.revert();
        else effect.apply();
      } catch (error) {
        failure ??= { error };
      }
    }
    return failure;
  }

  // --- stacks ------------------------------------------------------------

  clearRedo(): void {
    if (this.redoStack.length === 0) return;
    this.discard(this.redoStack.splice(0));
  }

  clear(): void {
    const entries = [...this.undoStack, ...this.redoStack];
    this.undoStack = [];
    this.redoStack = [];
    for (const entry of entries) releaseAll(entry.retained.splice(0));
    for (const state of this.continuations)
      if (state.fate === 'live') state.fate = 'detached';
    if (this.scope) {
      for (const entry of this.scope.detachedRedo)
        releaseAll(entry.retained.splice(0));
      this.scope.detachedRedo.length = 0;
    }
  }

  /** Release everything history holds; the manager is unusable afterwards. */
  destroy(): void {
    this.clear();
    this.listeners.added.clear();
    this.listeners.popped.clear();
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }

  peekUndo(): HistoryEntry | undefined {
    return this.undoStack[this.undoStack.length - 1];
  }

  peekRedo(): HistoryEntry | undefined {
    return this.redoStack[this.redoStack.length - 1];
  }

  /** Entries newest last, for inspection. */
  undoEntries(): readonly HistoryEntry[] {
    return this.undoStack;
  }

  redoEntries(): readonly HistoryEntry[] {
    return this.redoStack;
  }

  /** How many store retentions the stacks hold (for tests and diagnostics). */
  get retainedCount(): number {
    let count = 0;
    for (const entry of [...this.undoStack, ...this.redoStack])
      count += entry.retained.length;
    for (const entry of this.scope?.detachedRedo ?? [])
      count += entry.retained.length;
    return count;
  }

  relabel(entry: HistoryEntry, label: string): boolean {
    if (!this.undoStack.includes(entry as MutableEntry)) return false;
    (entry as MutableEntry).label = label;
    return true;
  }

  on(event: 'added' | 'popped', listener: HistoryListener): () => void {
    this.listeners[event].add(listener);
    return () => this.listeners[event].delete(listener);
  }

  private emit(event: 'added' | 'popped', payload: HistoryEvent): void {
    for (const listener of [...this.listeners[event]]) listener(payload);
  }

  /** Entries leaving history from the top: their retentions move to the
   * newest undo entry (see the module comment), or go when there is none. */
  private discard(entries: readonly MutableEntry[]): void {
    const retained = entries.flatMap((entry) => entry.retained.splice(0));
    if (retained.length === 0) return;
    const carrier = this.undoStack[this.undoStack.length - 1];
    if (carrier) carrier.retained.push(...retained);
    else releaseAll(retained);
  }

  /** Entries leaving from the bottom are older than everything left. */
  private trim(): void {
    if (this.scope !== null) return;
    if (this.undoStack.length <= this.limit) return;
    const removed = this.undoStack.splice(
      0,
      this.undoStack.length - this.limit,
    );
    for (const entry of removed) {
      releaseAll(entry.retained.splice(0));
      this.noteContinuationFate(entry.origin, 'detached');
    }
  }

  /** Whether a write is the open action's own (unlabelled writers of its). */
  private isActionWrite(scope: HistoryScope, origin: unknown): boolean {
    return (
      origin === scope.origin ||
      (scope.members.has(origin) && labelOf(origin) === undefined)
    );
  }

  /** The action's entry while it is still on the stack above the baseline. */
  private liveActionEntry(scope: HistoryScope): MutableEntry | null {
    const entry = scope.entry;
    return entry &&
      this.undoStack.lastIndexOf(entry) >= scope.baselineUndoLength
      ? entry
      : null;
  }

  private createEntry(
    origin: unknown,
    forAction = this.scope !== null && this.isActionWrite(this.scope, origin),
  ): MutableEntry {
    const scope = forAction ? this.scope : null;
    const ownLabel = labelOf(origin);
    return {
      id: (nextEntryId += 1),
      label: ownLabel ?? scope?.label,
      origin: ownLabel !== undefined ? origin : scope?.origin,
      meta: new Map(),
      steps: [],
      effects: [],
      index: new Map(),
      localOnly: false,
      retained: [],
    };
  }

  /** Append steps, folding a repeated property / entity / body into its
   * first occurrence (first `before`, last `after`). */
  private appendSteps(
    entry: MutableEntry,
    steps: readonly HistoryStep[],
  ): void {
    for (const step of steps) {
      const key = stepKey(step);
      const at = entry.index.get(key);
      if (at === undefined) {
        entry.index.set(key, entry.steps.length);
        entry.steps.push(step);
        continue;
      }
      const existing = entry.steps[at]!;
      if (existing.kind === 'property' && step.kind === 'property')
        entry.steps[at] = { ...existing, after: step.after };
      else if (existing.kind === 'lifecycle' && step.kind === 'lifecycle')
        entry.steps[at] = { ...existing, after: step.after };
      else if (existing.kind === 'text' && step.kind === 'text')
        entry.steps[at] = {
          ...existing,
          change: this.mergeText(existing.change, step.change),
        };
    }
  }
}
