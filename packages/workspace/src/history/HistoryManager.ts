/**
 * Document history that does not depend on how the document is stored. It
 * performs undo, redo and atomic rollback for `Undo` (see `../undo/Undo.ts`).
 *
 * An entry is one user action: its label and origin, free-form `meta` for
 * view sidecars (selection, caret), the store's own record of what changed
 * (ordered {@link HistoryStep}s: properties, entity lifecycle, text-body
 * changes), and reversible effects outside the document (local history
 * effects, late amendments).
 *
 * Undo inverts an entry's steps newest first, each only where the store still
 * holds what that step left behind; everything another writer has since
 * changed is left alone ("theirs wins", as merge3 and the server's agent undo
 * do). The writes undo makes are recorded by the store like any other and
 * become the redo entry, so redo is the same operation in the other direction.
 * An entry whose steps no longer change anything is dropped and the next one
 * undone instead, so a single undo always does something when it can. The same
 * holds for an entry of effects only, once a later change outside the document
 * has overtaken them.
 *
 * Grouping: consecutive tracked writes within {@link CAPTURE_TIMEOUT} of each
 * other share an entry unless {@link stopCapturing} closed it; inside an open
 * atomic action the action's own writes (its origin and the document's, see
 * {@link HistoryManager.beginScope}) join its entry however long it runs (only
 * `stopCapturing` splits it), while other writers keep the capture window
 * among their own writes and never join the action's entry; an
 * atomic action detaches the redo branch until its outcome is known, unless it
 * tidies up after undone steps ({@link HistoryManager.keepRedo}); the undo
 * stack keeps {@link HISTORY_LIMIT} entries.
 *
 * Rollback of a failed atomic action inverts the steps of the entries it
 * wrote, as undo does, with one more rule: an entity the action created is
 * not removed while another writer's content written during the action
 * survives inside it; the remote node on a page the action added, the text a
 * peer typed into a body it created. What the action itself wrote in there
 * still goes. Another tracked writer's entries (typing) are left in place.
 * What the action wrote to properties is taken back by their timelines
 * (below): a value a peer or another writer stored during the action stays.
 *
 * A held action ({@link HistoryManager.holdAction}) is background work kept
 * off both stacks until it lands as one new entry; an action open meanwhile
 * sees its writes as another writer's.
 *
 * Write timelines: while an atomic or held action is open, the writes of
 * several entries to one property interleave in time in an order their
 * places on the stack do not tell (an action can write over newer typing).
 * One `before` per entry cannot describe that, so
 * for every property written meanwhile history keeps the order of the writes
 * ({@link Timeline}): each entry's latest write, in time order, over the value
 * no entry can take back any more. Undoing or redoing an entry removes or
 * restores only its own writes; the property takes the newest remaining
 * write, or that base. Rolling back an action removes its writes for good.
 * Writes outside history (a peer's, a discarded held action's, an entry
 * trimmed off the bottom) are permanent: one replaces the base and makes
 * every earlier write irrelevant, and a value the store holds that the
 * timeline does not expect is such a write ("theirs wins"). Timelines are
 * released with the entries they describe; one holding a single entry's
 * write is dropped when the last action settles, as that entry's own step
 * says the same. Properties without a timeline undo by their steps.
 *
 * Retention: a batch may carry store resources kept alive for a later undo
 * (removed content). They follow the action, an undone entry hands them to
 * its redo counterpart, and are released when it leaves history: trimmed
 * from the bottom of the stack or cleared. An entry discarded from the top
 * (redo invalidated, rolled back, found dead) hands them to the newest
 * remaining undo entry instead, because an OLDER entry may still name an
 * incarnation the store reaches through them; that entry outlives every
 * older one. Redo contains entries transferred from the bounded undo stack.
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
  type PropertyStep,
  type TextChange,
  type TextChangeMerger,
} from '@repo/engine/history';

export const HISTORY_LIMIT = 100;
export const CAPTURE_TIMEOUT = 500;
/** Outside writes kept before keys history no longer follows are pruned. */
const OUTSIDE_WRITES_LIMIT = 4096;

/** A reversible change to state outside the document, carried by an entry. */
export interface HistoryEffect {
  readonly apply: () => void;
  readonly revert: () => void;
  /** Would replaying it now change anything? Without an answer it would. */
  readonly replays?: (kind: 'undo' | 'redo') => boolean;
  /** See {@link HistoryManager.endWithLocalEffect}. */
  readonly trailing?: true;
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
  /** Shared with this entry's undo and redo counterparts. */
  lineage: Lineage;
  /** Where its last write was made, see {@link HistoryManagerOptions.place}. */
  madeIn: unknown;
  /** The redo entry an action that kept redo was made over, by id: while it
   * is on the redo stack, this entry stands between it and the state it
   * redoes from (see {@link HistoryManager.keepRedo}). */
  overRedo?: number;
}

/** One action's identity in the write timelines (see {@link Timeline}). */
interface Lineage {
  /** Its writes count: its entry is on the undo stack, or it is held. */
  active: boolean;
  /** An entry overwritten by a held import still counts as its own undo step. */
  readonly background: boolean;
  /** Left history: its writes were made permanent or removed. */
  retired: boolean;
  /** The live entry carrying it (for pruning a single-writer timeline). */
  entry: MutableEntry | null;
  readonly timelines: Set<Timeline>;
  /** Property keys it is the first writer of (`firstWriters`), released with it. */
  readonly firstWritten: Set<string>;
}

/**
 * The writes to one property, in the order they were made (see the module
 * comment). Each lineage keeps only its latest write: whenever it is active
 * that write is newer than its earlier ones, and when inactive none of them
 * count. A permanent write empties `writes` into `base`, as it is newer than
 * all of them and always counts.
 */
interface Timeline {
  readonly key: string;
  base: unknown;
  readonly writes: Array<{
    readonly lineage: Lineage;
    readonly value: unknown;
  }>;
  /** Live lineages that wrote the property while it had this timeline,
   * including those a permanent write shadowed: their undo changes nothing
   * here. Any other lineage wrote it before the timeline began. */
  readonly seen: Set<Lineage>;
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
  /** Alternate text history used only if this action is rolled back. */
  textRollback?: Map<MutableEntry, Map<string, TextChange | null>>;
  textTransfers?: Map<MutableEntry, HistoryStep[]>;
  readonly label: string | undefined;
  readonly origin: unknown;
  baselineUndoLength: number;
  /** Origins whose writes are the action's own: its origin and the host's. */
  readonly members: ReadonlySet<unknown>;
  /** The entry the action writes into, once it has one. */
  entry: MutableEntry | null;
  /** Every entry the action opened (stopCapturing can split it). */
  readonly entries: Set<MutableEntry>;
  /** When another tracked writer last wrote during the action. */
  otherLastChange: number;
  readonly detachedRedo: MutableEntry[];
  /** See {@link HistoryManager.keepRedo}. */
  keepsRedo: boolean;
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
  /** Compares the incarnations of successive writes while recording. */
  readonly target: Pick<HistoryTarget, 'sameInstance'>;
  readonly now?: () => number;
  readonly captureTimeout?: number;
  readonly limit?: number;
  /** What the user works in, outside the document: a text open for typing. */
  readonly place?: () => unknown;
}

/** A property value an undo or redo is about to write. */
export interface HistoryPropertyWrite {
  readonly entity: HistoryEntityPath;
  readonly key: string;
  readonly value: unknown;
}

/** How one inversion treats what it finds (undo / redo vs rollback). */
interface InvertRules {
  /** Keep an entity the steps created when foreign content lives in it. */
  readonly keeps?: (entity: HistoryEntityPath) => boolean;
  /** The lineages this inversion removes or restores (their `active` flips),
   * and the lineages that wrote step `index`: properties with a timeline
   * are decided by it. */
  readonly flip: ReadonlySet<Lineage>;
  readonly ownerOf: (index: number) => Lineage;
}

let nextEntryId = 0;

function labelOf(origin: unknown): string | undefined {
  if (!origin || typeof origin !== 'object') return undefined;
  const label = (origin as { label?: unknown }).label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}

function propertyKey(entity: HistoryEntityPath, key: string): string {
  return `p\u0002${entityPathKey(entity)}\u0002${key}`;
}

function stepKey(step: HistoryStep): string {
  return step.kind === 'property'
    ? propertyKey(step.entity, step.key)
    : `${step.kind === 'lifecycle' ? 'l' : 't'}\u0002${entityPathKey(step.entity)}`;
}

/** A property its entry both set and removed again (coalesced writes): there is
 * nothing to revert, as for an entity an entry created and removed. A value
 * written back to what it was is a step still. */
function leftNothing(step: PropertyStep): boolean {
  return step.before === ABSENT && step.after === ABSENT;
}

/** What inverting `step` writes over `current` when no timeline decides the
 * property, or null: theirs wins once the store left what the step wrote. */
function plainInversion(
  step: PropertyStep,
  current: unknown,
): { write: unknown } | null {
  return historyValuesEqual(current, step.after)
    ? { write: step.before }
    : null;
}

function releaseAll(retained: readonly HistoryRetention[]): void {
  for (const retention of retained) retention.release();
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
  /** Collects the store's record of the writes an undo/redo is making. */
  private counterpart: MutableEntry | null = null;
  /** Values the last inversion found over its steps' writes (null: one a
   * writer outside history is known to have left). */
  private overwrites: Array<{ key: string; value: unknown } | null> = [];
  /** Property step key → the value a writer outside history (a peer, the
   * agent) last wrote there, kept only for keys history still follows. */
  private readonly outsideWrites = new Map<string, unknown>();
  /** Property step key → its write timeline. */
  private readonly timelines = new Map<string, Timeline>();
  /** Held actions open (see `recording`) → the entry each writes into. */
  private readonly openHolds = new Map<
    object,
    () => MutableEntry | undefined
  >();
  /** Timelines started while actions were open, pruned when the last one
   * settles. */
  private readonly startedTimelines = new Set<Timeline>();
  /** While actions are open: property step key → the one action that wrote
   * it so far (no timeline yet). */
  private readonly firstWriters = new Map<string, Lineage>();
  /** Peer writes storing the value the open action left (`notePeerHold`). */
  private peerHolds: Lineage | null = null;
  private readonly listeners = {
    added: new Set<HistoryListener>(),
    popped: new Set<HistoryListener>(),
  };
  private readonly mergeText: TextChangeMerger;
  private readonly target: HistoryManagerOptions['target'];
  private readonly now: () => number;
  private readonly captureTimeout: number;
  private readonly limit: number;
  private readonly place: () => unknown;

  constructor(options: HistoryManagerOptions) {
    this.mergeText = options.mergeText;
    this.target = options.target;
    this.now = options.now ?? (() => Date.now());
    this.captureTimeout = options.captureTimeout ?? CAPTURE_TIMEOUT;
    this.limit = options.limit ?? HISTORY_LIMIT;
    this.place = options.place ?? (() => null);
  }

  // --- recording ---------------------------------------------------------

  /**
   * Record one tracked (undoable) store transaction. Returns whether it
   * opened a new entry (`true`) or joined the open one.
   */
  recordTracked(batch: HistoryBatch): boolean {
    const now = this.now();
    const top = this.undoStack[this.undoStack.length - 1];
    let added = false;
    // An open atomic action owns its own writes however long it runs: they
    // join its entry, never another writer's (typing in a text editor keeps
    // the capture window). Only explicit capture boundaries split it.
    const scope = this.scope;
    const member = scope !== null && this.isActionWrite(scope, batch.origin);
    if (!member || !scope.keepsRedo) this.clearRedo();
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
    this.forgetOutsideWrites(batch.steps);
    const entry = target ?? this.createEntry(batch.origin);
    this.noteWrites(entry, batch.steps);
    this.appendSteps(entry, batch.steps);
    if (batch.retention) entry.retained.push(batch.retention);
    entry.madeIn = this.place();
    if (target) entry.localOnly = false;
    else {
      this.undoStack.push(entry);
      if (member) {
        scope.entry = entry;
        scope.entries.add(entry);
      }
      added = true;
      this.emit('added', { entry, origin: batch.origin, type: 'undo' });
    }
    if (scope) {
      if (member) {
        const remaining = scope.textRollback?.get(entry);
        if (remaining)
          for (const step of batch.steps) {
            if (step.kind !== 'text') continue;
            const key = stepKey(step);
            const prior = remaining.get(key);
            if (prior !== undefined)
              remaining.set(
                key,
                prior ? this.mergeText(prior, step.change) : step.change,
              );
          }
      } else this.observeReplacements(scope, batch, entry);
    }
    this.lastChange = now;
    if (scope && !member) {
      scope.otherLastChange = now;
      // What another writer wrote keeps entities alive through a rollback.
      for (const step of batch.steps) this.rememberForeign(scope, step);
    } else if (scope) {
      for (const step of batch.steps)
        if (step.kind === 'lifecycle' && step.after !== null)
          scope.created.add(entityPathKey(step.entity));
    }
    this.trim();
    return added;
  }

  /** Even an untracked replacement supersedes an interrupted action's text. */
  observeUntrackedReplacements(batch: HistoryBatch): void {
    if (this.scope) this.observeReplacements(this.scope, batch, null);
  }

  /**
   * If another writer replaces a body mid-action, restoring the earlier
   * deletions would splice stale words into the replacement. On rollback,
   * transfer that prefix to the surviving writer so its own undo restores
   * the original text. A successful action keeps its normal history.
   */
  private observeReplacements(
    scope: HistoryScope,
    batch: HistoryBatch,
    writer: MutableEntry | null,
  ): void {
    for (const step of batch.steps) {
      if (step.kind !== 'text' || !step.replacesBody) continue;
      const key = stepKey(step);
      for (const entry of scope.entries) {
        const at = entry.index.get(key);
        if (at === undefined) continue;
        const earlier = entry.steps[at]!;
        if (earlier.kind !== 'text') continue;
        const rollback = (scope.textRollback ??= new Map());
        let remaining = rollback.get(entry);
        if (!remaining) rollback.set(entry, (remaining = new Map()));
        const prefix = remaining.has(key) ? remaining.get(key) : earlier.change;
        remaining.set(key, null);
        if (!writer || !prefix) continue;
        const transfers = (scope.textTransfers ??= new Map());
        let steps = transfers.get(writer);
        if (!steps) transfers.set(writer, (steps = []));
        steps.push({ ...earlier, change: prefix });
      }
    }
  }

  /** Record a transaction this manager wrote (an undo/redo or a rollback). */
  recordHistory(batch: HistoryBatch): void {
    this.forgetOutsideWrites(batch.steps);
    const counterpart = this.counterpart;
    if (!counterpart) {
      // A rollback's own writes are never undone again.
      batch.retention?.release();
      return;
    }
    this.appendSteps(counterpart, batch.steps);
    if (batch.retention) counterpart.retained.push(batch.retention);
  }

  /** Fold a write completing an edit into the newest entry whose value it replaces. */
  recordFollowUp(batch: HistoryBatch): void {
    const steps = batch.steps.filter((step) => step.kind === 'property');
    this.forgetOutsideWrites(steps);
    const claims = (entry: MutableEntry, step: HistoryStep): boolean => {
      const at = entry.index.get(stepKey(step));
      const written = at === undefined ? undefined : entry.steps[at];
      return (
        step.kind === 'property' &&
        written?.kind === 'property' &&
        historyValuesEqual(written.after, step.before)
      );
    };
    for (let at = this.undoStack.length - 1; at >= 0; at -= 1) {
      const entry = this.undoStack[at]!;
      if (!steps.some((step) => claims(entry, step))) continue;
      this.noteWrites(entry, steps);
      this.appendSteps(entry, steps);
      if (batch.retention) entry.retained.push(batch.retention);
      return;
    }
    batch.retention?.release();
  }

  /**
   * Record another writer's transaction (a peer, the server): its writes to
   * properties with a timeline are permanent, and while an atomic action is
   * open what it wrote keeps entities alive through a rollback.
   */
  recordForeign(batch: HistoryBatch): void {
    batch.retention?.release();
    this.noteOutsideWrites(batch.steps);
    this.noteForeign(batch.steps);
    this.observeForeign(batch.steps);
  }

  private noteOutsideWrites(steps: readonly HistoryStep[]): void {
    for (const step of steps) {
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      if (this.followsProperty(key)) this.outsideWrites.set(key, step.after);
    }
    // Bounded: forget keys no entry or timeline follows any more.
    if (this.outsideWrites.size > OUTSIDE_WRITES_LIMIT)
      for (const key of this.outsideWrites.keys())
        if (!this.followsProperty(key)) this.outsideWrites.delete(key);
  }

  /** This client wrote over these properties: an outside writer's value is
   * no longer theirs to have left. */
  private forgetOutsideWrites(steps: readonly HistoryStep[]): void {
    if (this.outsideWrites.size === 0) return;
    for (const step of steps)
      if (step.kind === 'property') this.outsideWrites.delete(stepKey(step));
  }

  /** Can a write to this property still change what undo, redo or a
   * rollback does? */
  private followsProperty(key: string): boolean {
    if (this.timelines.has(key) || this.firstWriters.has(key)) return true;
    for (const entry of this.undoStack) if (entry.index.has(key)) return true;
    for (const entry of this.redoStack) if (entry.index.has(key)) return true;
    return false;
  }

  /**
   * Which properties a foreign transaction must be recorded for, or null for
   * everything (an open action also keeps what peers create inside it).
   */
  foreignWriteFilter():
    ((entity: HistoryEntityPath, key: string) => boolean) | null {
    if (this.scope) return null;
    return (entity, key) => this.followsProperty(propertyKey(entity, key));
  }

  private observeForeign(steps: readonly HistoryStep[]): void {
    const scope = this.scope;
    if (scope) for (const step of steps) this.rememberForeign(scope, step);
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

  // --- write timelines ---------------------------------------------------

  /**
   * `entry` (before its steps merge `steps` in) writes these properties:
   * append each write to its timeline, starting one while an action is open
   * once a second writer meets the property. A `before` the timeline does
   * not expect was left by a writer outside history, permanently. A held
   * action writing over entries' writes starts a timeline with them,
   * however long before it they were made: undoing or redoing them while it
   * is held must still count once it lands.
   */
  private noteWrites(
    entry: MutableEntry,
    steps: readonly HistoryStep[],
    held = false,
  ): void {
    if (!this.recording && this.timelines.size === 0) return;
    const lineage = entry.lineage;
    // History stopped following this action (cleared while it was held).
    if (lineage.retired) return;
    for (const step of steps) {
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      // A write storing the value already there (Yjs reports one) takes no
      // place of its own: it would hide the writes under it. It moves only
      // its action's own write.
      const equal = historyValuesEqual(step.before, step.after);
      let timeline = this.timelines.get(key);
      if (!timeline) {
        if (!this.recording || equal) continue;
        // One action's writes alone are what its own step says.
        const first = this.firstWriters.get(key);
        if (first && !first.retired && first !== lineage)
          timeline = this.startTimeline(key, first, step.before, lineage)!;
        else {
          // A held action meets the entries' writes it writes over.
          const stacked =
            held && !first
              ? this.startTimeline(key, undefined, step.before, lineage)
              : undefined;
          if (!stacked) {
            this.firstWriters.set(key, lineage);
            lineage.firstWritten.add(key);
            continue;
          }
          timeline = stacked;
        }
      }
      // It moves the action's own write only when that write is the one
      // counting: over another writer's value it would hide that writer,
      // and the action's step does not take it in either (`appendSteps`).
      if (equal) {
        const counting = this.countingWrite(timeline);
        if (counting < 0 || timeline.writes[counting]!.lineage !== lineage) {
          if (!historyValuesEqual(step.before, this.timelineValue(timeline)))
            this.settleTimeline(timeline, step.before);
          continue;
        }
      }
      if (!timeline.seen.has(lineage)) {
        // The entry wrote the property before its timeline began, and that
        // value is the base: it is the entry's, so the base is what it replaced.
        const at = entry.index.get(key);
        const previous = at === undefined ? undefined : entry.steps[at];
        if (
          previous?.kind === 'property' &&
          historyValuesEqual(previous.after, timeline.base)
        )
          timeline.base = previous.before;
      }
      if (!historyValuesEqual(step.before, this.timelineValue(timeline)))
        this.settleTimeline(timeline, step.before);
      this.placeWrite(timeline, lineage, step.after, 'last');
    }
  }

  /** A writer outside history wrote these properties: permanently. */
  private noteForeign(steps: readonly HistoryStep[]): void {
    if (this.timelines.size === 0 && this.firstWriters.size === 0) return;
    for (const step of steps) {
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      let timeline = this.timelines.get(key);
      // Leaving the value history expects hides nothing under it.
      if (
        timeline
          ? historyValuesEqual(step.after, this.timelineValue(timeline))
          : historyValuesEqual(step.before, step.after)
      ) {
        // Over the open action's own write it still re-bases a rollback:
        // that never writes past a peer's write made during the action.
        if (this.leftByOpenAction(key, timeline))
          this.notePeerHold(key, timeline, step);
        continue;
      }
      if (!timeline) {
        // Over an action's write, it is newer than that write.
        const first = this.firstWriters.get(key);
        if (!first || first.retired) continue;
        timeline = this.startTimeline(key, first, step.before)!;
      }
      this.settleTimeline(timeline, step.after);
    }
  }

  /**
   * A peer stored the value the open action's write left. Undo judges by
   * what the store holds, so it takes no place for undo: the write counts
   * only for this action's rollback, which makes it permanent
   * ({@link settlePeerHolds}).
   */
  private notePeerHold(
    key: string,
    timeline: Timeline | undefined,
    step: PropertyStep,
  ): void {
    if (!timeline) {
      const first = this.firstWriters.get(key);
      if (!first) return;
      timeline = this.startTimeline(key, first, step.before)!;
    }
    this.peerHolds ??= {
      active: true,
      background: false,
      retired: false,
      entry: null,
      timelines: new Set(),
      firstWritten: new Set(),
    };
    this.placeWrite(timeline, this.peerHolds, step.after, 'last');
  }

  /** The open action settled: its peer holds stand for good (rolled back)
   * or are gone (committed). */
  private settlePeerHolds(permanent: boolean): void {
    const holds = this.peerHolds;
    if (!holds) return;
    this.peerHolds = null;
    this.retireLineage(holds, permanent);
  }

  /** Is the property's current value the open atomic action's own write? */
  private leftByOpenAction(
    key: string,
    timeline: Timeline | undefined,
  ): boolean {
    const scope = this.scope;
    if (!scope) return false;
    let lineage: Lineage | undefined;
    if (timeline) {
      const at = this.countingWrite(timeline);
      lineage = at < 0 ? undefined : timeline.writes[at]!.lineage;
    } else lineage = this.firstWriters.get(key);
    if (!lineage || lineage.retired || !lineage.entry) return false;
    return scope.entries.has(lineage.entry);
  }

  /**
   * From here on the order of the writes to `key` matters: a second writer
   * met `first`'s write while actions are open, or a held action writes over
   * entries' writes. History followed only the writes made since actions
   * opened, so the timeline lists every stack entry's write in the order they
   * were made (the undo stack bottom up, then the undone entries on the redo
   * stack, oldest (top) first) and last `first`'s when it is a held
   * action's; each over the value the one before it wrote. A write that one
   * does not explain was a writer outside history's: the list starts after
   * it, and the oldest write listed replaced the base. Without `first`,
   * undefined when no entry wrote the property; `base` when nothing does.
   */
  private startTimeline(
    key: string,
    first: Lineage | undefined,
    base: unknown,
    writer?: Lineage,
  ): Timeline | undefined {
    const writes: { lineage: Lineage; under: unknown; value: unknown }[] = [];
    const add = (lineage: Lineage) => {
      const entry = lineage.entry;
      const at = entry?.index.get(key);
      const step = at === undefined ? undefined : entry!.steps[at];
      if (step?.kind !== 'property') return;
      // An undone entry's step is its counterpart's: the write inverted.
      const [under, value] = lineage.active
        ? [step.before, step.after]
        : [step.after, step.before];
      writes.push({ lineage, under, value });
    };
    const stacked = (entry: MutableEntry) => {
      const lineage = entry.lineage;
      if (lineage.retired || lineage === writer || lineage === first) return;
      if (entry.index.has(key)) add(lineage);
    };
    for (const entry of this.undoStack) stacked(entry);
    for (let at = this.redoStack.length - 1; at >= 0; at -= 1)
      stacked(this.redoStack[at]!);
    if (first) add(first);
    if (writes.length === 0 && !first) return undefined;
    let from = writes.length - 1;
    while (
      from > 0 &&
      historyValuesEqual(writes[from]!.under, writes[from - 1]!.value)
    )
      from -= 1;
    const timeline: Timeline = {
      key,
      base: from < 0 ? base : writes[from]!.under,
      writes: [],
      seen: new Set(),
    };
    this.timelines.set(key, timeline);
    this.startedTimelines.add(timeline);
    for (const { lineage, value } of writes.slice(Math.max(from, 0)))
      this.placeWrite(timeline, lineage, value, 'last');
    return timeline;
  }

  /** A permanent write of `value`, newer than every write listed. */
  private settleTimeline(timeline: Timeline, value: unknown): void {
    timeline.writes.length = 0;
    timeline.base = value;
  }

  /** `lineage`'s latest write, newest (`last`) or older than every listed. */
  private placeWrite(
    timeline: Timeline,
    lineage: Lineage,
    value: unknown,
    where: 'first' | 'last',
  ): void {
    const at = timeline.writes.findIndex((write) => write.lineage === lineage);
    if (at >= 0) timeline.writes.splice(at, 1);
    if (where === 'last') timeline.writes.push({ lineage, value });
    else timeline.writes.unshift({ lineage, value });
    timeline.seen.add(lineage);
    lineage.timelines.add(timeline);
  }

  /** The write whose value the timeline leaves, with the lineages in
   * `flip` toggled (-1: the base). */
  private countingWrite(
    timeline: Timeline,
    flip?: ReadonlySet<Lineage>,
  ): number {
    for (let at = timeline.writes.length - 1; at >= 0; at -= 1) {
      const { lineage } = timeline.writes[at]!;
      if (flip?.has(lineage) ? !lineage.active : lineage.active) return at;
    }
    return -1;
  }

  private writeValue(timeline: Timeline, at: number): unknown {
    return at < 0 ? timeline.base : timeline.writes[at]!.value;
  }

  /** The value the timeline leaves. */
  private timelineValue(timeline: Timeline): unknown {
    return this.writeValue(timeline, this.countingWrite(timeline));
  }

  /**
   * What inverting step `index` writes to a property with a timeline, or
   * null: the value the timeline leaves once `rules.flip` is toggled, when
   * the store still holds the value it leaves now.
   */
  private timelineInversion(
    timeline: Timeline,
    step: PropertyStep,
    current: unknown,
    rules: InvertRules,
    index: number,
    decided: Set<Timeline>,
  ): { write: unknown } | null {
    // One inversion decides a property once (a rollback's entries can
    // all have written it).
    if (decided.has(timeline)) return null;
    const owner = rules.ownerOf(index);
    if (timeline.seen.has(owner)) {
      decided.add(timeline);
      const next = this.writeValue(
        timeline,
        this.countingWrite(timeline, rules.flip),
      );
      if (historyValuesEqual(next, current)) {
        // A permanent write took the place of the owner's own.
        if (!timeline.writes.some((write) => write.lineage === owner))
          this.overwrites.push(null);
        // Nothing to write, but the way back reconsiders the property: what
        // it leaves then depends on which other writes still count.
        if (this.counterpart)
          this.appendSteps(this.counterpart, [
            { ...step, before: current, after: current },
          ]);
        return null;
      }
      if (historyValuesEqual(current, this.timelineValue(timeline)))
        return { write: next };
      // A writer outside history wrote last: theirs wins, for good.
      this.overwrites.push({ key: stepKey(step), value: current });
      this.settleTimeline(timeline, current);
      return null;
    }
    // The step's action wrote the property before the timeline began, so
    // its write is older than every listed one: it decides only when none
    // of those counts and the base is its value.
    if (
      !historyValuesEqual(current, step.after) ||
      !historyValuesEqual(timeline.base, step.after) ||
      this.countingWrite(timeline, rules.flip) >= 0
    )
      return null;
    decided.add(timeline);
    // History no longer follows that action (cleared while it was held): its
    // step moves the base and takes no place in the timeline.
    if (owner.retired) {
      timeline.base = step.before;
      return { write: step.before };
    }
    // Undo: its write leaves `after` over the `before` it replaced. Redo
    // (the counterpart's step): it leaves `before` over `after`.
    this.placeWrite(
      timeline,
      owner,
      owner.active ? step.after : step.before,
      'first',
    );
    if (owner.active) timeline.base = step.before;
    return { write: step.before };
  }

  /** Timelines start while an atomic or held action is open. */
  private get recording(): boolean {
    return this.openHolds.size > 0 || this.scope !== null;
  }

  private endRecording(): void {
    if (this.recording) return;
    for (const lineage of this.firstWriters.values())
      lineage.firstWritten.clear();
    this.firstWriters.clear();
    this.pruneTimelines();
  }

  /**
   * The entries' actions left history. `permanent`: their writes stand for
   * good (trimmed off the bottom, a discarded held action); otherwise they
   * are gone (rolled back, redo dropped, found dead).
   */
  private retireLineages(
    entries: readonly MutableEntry[],
    permanent: boolean,
  ): void {
    for (const entry of entries) this.retireLineage(entry.lineage, permanent);
  }

  private retireLineage(lineage: Lineage, permanent: boolean): void {
    if (lineage.retired) return;
    lineage.retired = true;
    lineage.entry = null;
    // Its first writes start no timeline any more (`noteWrites`): what is
    // kept per property while an action is open goes with the history.
    for (const key of lineage.firstWritten)
      if (this.firstWriters.get(key) === lineage) this.firstWriters.delete(key);
    lineage.firstWritten.clear();
    for (const timeline of lineage.timelines) {
      const at = timeline.writes.findIndex(
        (write) => write.lineage === lineage,
      );
      if (at >= 0) {
        if (permanent && lineage.active) {
          timeline.base = timeline.writes[at]!.value;
          timeline.writes.splice(0, at + 1);
        } else timeline.writes.splice(at, 1);
      }
      timeline.seen.delete(lineage);
      if (timeline.seen.size === 0) this.dropTimeline(timeline);
    }
    lineage.timelines.clear();
  }

  private dropTimeline(timeline: Timeline): void {
    if (this.timelines.get(timeline.key) === timeline)
      this.timelines.delete(timeline.key);
    this.startedTimelines.delete(timeline);
    for (const lineage of timeline.seen) lineage.timelines.delete(timeline);
  }

  /**
   * The last open action settled: a timeline holding a single entry's write
   * says what that entry's own step says, so the step alone decides again.
   */
  private pruneTimelines(): void {
    for (const timeline of this.startedTimelines) {
      if (timeline.seen.size !== 1 || timeline.writes.length !== 1) continue;
      const { lineage, value } = timeline.writes[0]!;
      const entry = lineage.entry;
      const at = entry?.index.get(timeline.key);
      const step = at === undefined ? undefined : entry!.steps[at];
      if (step?.kind !== 'property') continue;
      const [before, after] = lineage.active
        ? [timeline.base, value]
        : [value, timeline.base];
      if (
        historyValuesEqual(step.before, before) &&
        historyValuesEqual(step.after, after)
      )
        this.dropTimeline(timeline);
    }
    this.startedTimelines.clear();
  }

  /** Has an open held action written something `entry` wrote? */
  private heldActionOverwrote(entry: MutableEntry): boolean {
    for (const held of this.openHolds.values()) {
      const writer = held();
      if (!writer) continue;
      for (const key of entry.index.keys())
        if (writer.index.has(key)) return true;
    }
    return false;
  }

  /** Did an action that landed in the background, still counting, write
   * after `entry` a property `entry` wrote? */
  private backgroundOverwrote(entry: MutableEntry): boolean {
    const lineage = entry.lineage;
    for (const timeline of lineage.timelines) {
      const at = timeline.writes.findIndex(
        (write) => write.lineage === lineage,
      );
      if (at < 0) continue;
      for (let later = at + 1; later < timeline.writes.length; later += 1) {
        const other = timeline.writes[later]!.lineage;
        if (other.background && other.active && !other.retired) return true;
      }
    }
    return false;
  }

  /** Did the last inversion meet a value no entry left on `stack` explains,
   * i.e. one a writer outside history wrote over its own? */
  private foreignOverwrote(stack: readonly MutableEntry[]): boolean {
    const found = this.overwrites;
    this.overwrites = [];
    return found.some((overwrite) => {
      if (!overwrite) return true;
      // Only a peer's or the agent's write is consumed; this client's own
      // untracked writes (derived geometry) leave a dead entry, skipped.
      if (
        !this.outsideWrites.has(overwrite.key) ||
        !historyValuesEqual(
          this.outsideWrites.get(overwrite.key),
          overwrite.value,
        )
      )
        return false;
      return !stack.some((entry) => {
        const at = entry.index.get(overwrite.key);
        const step = at === undefined ? undefined : entry.steps[at];
        return (
          step?.kind === 'property' &&
          historyValuesEqual(step.after, overwrite.value)
        );
      });
    });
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
      joins.madeIn = this.place();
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

  /**
   * End the newest step with the user leaving `place`, already done: one undo
   * takes both back, and leaving is no step of its own. Without a document
   * change made in `place` on top there is no step to end, and it stays outside
   * history.
   */
  endWithLocalEffect(effect: HistoryEffect, place: unknown): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && top.steps.length > 0 && top.madeIn === place)
      top.effects.push({
        apply: effect.apply,
        revert: effect.revert,
        trailing: true,
      });
    this.stopCapturing();
  }

  /** Attach a late, already-applied amendment to the entry `origin` wrote. */
  amend(origin: unknown, amendment: HistoryEffect): boolean {
    const matches = this.undoStack.filter((entry) => entry.origin === origin);
    if (matches.length !== 1) return false;
    matches[0]!.effects.push(amendment);
    return true;
  }

  /** Import writes stay off both stacks until commit places the completed action on top. */
  holdAction(origin: unknown): HeldHistoryAction {
    let entry: MutableEntry | undefined;
    const retained: HistoryRetention[] = [];
    let open = true;
    const hold = {};
    this.openHolds.set(hold, () => entry);
    const settle = () => {
      open = false;
      this.openHolds.delete(hold);
    };
    return {
      record: (batch) => {
        if (!open) {
          batch.retention?.release();
          return;
        }
        if (batch.retention) retained.push(batch.retention);
        if (batch.steps.length === 0) return;
        this.forgetOutsideWrites(batch.steps);
        if (!entry) {
          entry = this.createEntry(origin, false, true);
          if (!this.openHolds.has(hold)) entry.lineage.retired = true;
        }
        this.observeForeign(batch.steps);
        this.noteWrites(entry, batch.steps, true);
        this.appendSteps(entry, batch.steps);
      },
      commit: () => {
        if (!open) return false;
        settle();
        if (!entry) {
          releaseAll(retained);
          this.endRecording();
          return false;
        }
        this.clearRedo();
        // Stamp commit order: manual edits made during the import lie below it.
        const label = labelOf(origin);
        entry = {
          ...entry,
          id: ++nextEntryId,
          label,
          origin: label === undefined ? undefined : origin,
        };
        entry.lineage.entry = entry;
        if (this.scope) this.scope.otherLastChange = 0;
        else this.lastChange = 0;
        entry.retained.push(...retained);
        this.undoStack.push(entry);
        this.emit('added', { entry, origin, type: 'undo' });
        this.trim();
        this.endRecording();
        return true;
      },
      discard: () => {
        if (!open) return;
        settle();
        // Its writes stand outside history.
        if (entry) this.retireLineages([entry], true);
        releaseAll(retained);
        this.endRecording();
      },
    };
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
      keepsRedo: false,
      settled: false,
      created: new Set(),
      foreign: { records: new Map(), byPrefix: new Map() },
    };
    this.scope = scope;
    return scope;
  }

  /**
   * The open action, which has written nothing yet, tidies up after undone
   * steps instead of starting anew: redo keeps them. Its entry then stands
   * before the redo it was made over. That redo takes the action back first,
   * and undoing the action leaves redo as it was. A later edit drops redo as
   * ever and makes the entry an ordinary one.
   */
  keepRedo(): void {
    const scope = this.scope;
    if (!scope || this.undoStack.length > scope.baselineUndoLength) return;
    scope.keepsRedo = true;
    this.redoStack.push(...scope.detachedRedo.splice(0));
  }

  /** A committed action invalidates the detached redo branch. */
  commitScope(scope: HistoryScope): void {
    this.settle(scope);
    this.settlePeerHolds(false);
    if (scope.keepsRedo) {
      const redo = this.redoStack[this.redoStack.length - 1];
      for (const entry of scope.entries) entry.overRedo = redo?.id;
    } else {
      // Anything that left redo while the action ran is gone for good.
      this.discard(this.redoStack.splice(0));
      this.discard(scope.detachedRedo);
    }
    this.trim();
    this.endRecording();
  }

  /**
   * Roll a failed action back: invert the steps of every entry it wrote
   * (newest first, theirs wins, foreign content kept; see the module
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
        for (const [writer, prefix] of scope.textTransfers ?? [])
          this.appendSteps(writer, prefix);
        const steps: HistoryStep[] = [];
        const owners: Lineage[] = [];
        for (const entry of entries) {
          const remaining = scope.textRollback?.get(entry);
          for (const step of entry.steps) {
            if (remaining && step.kind === 'text') {
              const change = remaining.get(stepKey(step));
              if (change === null) continue;
              steps.push(change ? { ...step, change } : step);
            } else steps.push(step);
            owners.push(entry.lineage);
          }
        }
        this.invertSteps(steps, target, {
          keeps: (entity) => this.foreignContentLives(scope, entity, target),
          flip: new Set(entries.map((entry) => entry.lineage)),
          ownerOf: (index) => owners[index]!,
        });
      }
    } finally {
      this.settlePeerHolds(true);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index]!;
        const effectFailure = this.runEffects(entry.effects, 'undo');
        firstFailure ??= effectFailure;
        this.emit('popped', { entry, origin: this, type: 'undo' });
      }
      if (!scope.keepsRedo) {
        this.discard(this.redoStack.splice(0));
        // Another writer's entries stay: redo no longer follows the state,
        // so it is invalidated as a commit would.
        if (others.length) this.discard(scope.detachedRedo);
        else this.redoStack = [...scope.detachedRedo];
      }
      this.discard(entries);
      this.lastChange = 0;
      this.trim();
      this.endRecording();
    }
    if (firstFailure) throw firstFailure.error;
  }

  /** Is `entry` one the open atomic action wrote? */
  isActionEntry(entry: HistoryEntry): boolean {
    return this.scope?.entries.has(entry as MutableEntry) ?? false;
  }

  get activeScope(): HistoryScope | null {
    return this.scope;
  }

  /** A peer write may affect an open rollback or a property tracked across writes. */
  get tracksForeignWrites(): boolean {
    return (
      this.scope !== null ||
      this.timelines.size > 0 ||
      this.firstWriters.size > 0 ||
      this.undoStack.length > 0 ||
      this.redoStack.length > 0
    );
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
          target.sameInstance(current, record.after, record.entity)
        )
          return true;
      } else if (target.textChangeIsLive(record.entity, record.change)) {
        return true;
      }
    }
    return false;
  }

  // --- undo / redo -------------------------------------------------------

  /** Undo the newest entry that still changes something, or that a write
   * outside history replaced (consumed as its own step). */
  undo(target: HistoryTarget): HistoryEntry | null {
    return this.pop('undo', target);
  }

  redo(target: HistoryTarget): HistoryEntry | null {
    return this.pop('redo', target);
  }

  /**
   * The writes the next undo or redo makes, read without making them, when
   * plain property writes are all it does. Null when it also restores
   * entities, text or local effects, when other actions' writes take part in
   * deciding a value, or when nothing it wrote is left to revert.
   */
  nextPropertyWrites(
    kind: 'undo' | 'redo',
    target: Pick<HistoryTarget, 'readProperty'>,
  ): readonly HistoryPropertyWrite[] | null {
    const entry = this.next(kind);
    if (!entry || entry.effects.length > 0) return null;
    if (kind === 'redo' && this.entriesOver(entry).length > 0) return null;
    const writes: HistoryPropertyWrite[] = [];
    for (const step of entry.steps) {
      if (step.kind !== 'property') return null;
      if (this.timelines.size > 0 && this.timelines.has(stepKey(step)))
        return null;
      if (leftNothing(step)) continue;
      const { entity, key } = step;
      const current = target.readProperty(entity, key);
      const inversion =
        current === UNRESOLVED ? null : plainInversion(step, current);
      if (inversion) writes.push({ entity, key, value: inversion.write });
    }
    return writes.length > 0 ? writes : null;
  }

  /** Undo or redo the next effective entry. An edit a held import, or a writer
   * outside history, covers still consumes its own step without reaching past it. */
  private pop(
    kind: 'undo' | 'redo',
    target: HistoryTarget,
  ): HistoryEntry | null {
    const from = kind === 'undo' ? this.undoStack : this.redoStack;
    const to = kind === 'undo' ? this.redoStack : this.undoStack;
    const dead: MutableEntry[] = [];
    try {
      while (from.length) {
        if (kind === 'redo') this.takeBackOver(from[from.length - 1]!, target);
        const entry = from.pop()!;
        if (this.overtaken(entry, kind)) {
          dead.push(entry);
          continue;
        }
        const { counterpart, performed } = this.invertEntry(
          entry,
          kind,
          target,
        );
        const dropped = !entry.localOnly && !performed;
        // An edit a later write outside history replaced is consumed as its
        // own step rather than reaching past it.
        if (
          dropped &&
          entry.effects.every((effect) => effect.trailing) &&
          !this.foreignOverwrote(from) &&
          !this.heldActionOverwrote(entry) &&
          !this.backgroundOverwrote(entry)
        ) {
          this.retireLineage(entry.lineage, false);
          dead.push(entry, counterpart);
          continue;
        }
        counterpart.localOnly = !performed || entry.localOnly;
        counterpart.effects = entry.effects;
        counterpart.lineage.entry = counterpart;
        counterpart.retained.unshift(...entry.retained);
        if (kind === 'undo') this.lastChange = 0;
        const redo = kind === 'undo' ? this.redoUnder(entry) : undefined;
        if (redo) this.joinRedo(counterpart, redo);
        else {
          to.push(counterpart);
          this.emit('added', {
            entry: counterpart,
            origin: this,
            type: kind === 'undo' ? 'redo' : 'undo',
          });
        }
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

  /** Invert `entry`'s steps; what that writes is recorded as its counterpart. */
  private invertEntry(
    entry: MutableEntry,
    kind: 'undo' | 'redo',
    target: HistoryTarget,
  ): { counterpart: MutableEntry; performed: boolean } {
    const counterpart = this.createEntry(entry.origin);
    counterpart.label = entry.label;
    counterpart.origin = entry.origin;
    counterpart.lineage = entry.lineage;
    counterpart.madeIn = entry.madeIn;
    this.counterpart = counterpart;
    try {
      const performed = this.invertSteps(entry.steps, target, {
        flip: new Set([entry.lineage]),
        ownerOf: () => entry.lineage,
      });
      entry.lineage.active = kind === 'redo';
      return { counterpart, performed };
    } catch (error) {
      counterpart.retained.unshift(...entry.retained);
      this.discard([counterpart]);
      throw error;
    } finally {
      this.counterpart = null;
    }
  }

  /** The actions made over `redo` that kept it, newest first. */
  private entriesOver(redo: MutableEntry): MutableEntry[] {
    return this.undoStack
      .filter((entry) => entry.overRedo === redo.id)
      .reverse();
  }

  /** The redo entry an action that kept redo stands before, while it lasts. */
  private redoUnder(entry: MutableEntry): MutableEntry | undefined {
    return entry.overRedo === undefined
      ? undefined
      : this.redoStack.find((redo) => redo.id === entry.overRedo);
  }

  /** An action made over `redo` was taken back and is no step any more: what
   * it kept alive is what `redo` goes on from. */
  private joinRedo(counterpart: MutableEntry, redo: MutableEntry): void {
    this.retireLineage(counterpart.lineage, false);
    redo.retained.push(...counterpart.retained.splice(0));
  }

  /** Back to the state `redo` was undone to: the actions made over it go. */
  private takeBackOver(redo: MutableEntry, target: HistoryTarget): void {
    for (const entry of this.entriesOver(redo)) {
      this.undoStack.splice(this.undoStack.indexOf(entry), 1);
      const { counterpart } = this.invertEntry(entry, 'undo', target);
      counterpart.retained.unshift(...entry.retained);
      this.joinRedo(counterpart, redo);
      const failure = this.runEffects(entry.effects, 'undo');
      this.emit('popped', { entry, origin: this, type: 'undo' });
      if (failure) throw failure.error;
    }
  }

  /**
   * Invert `steps`, newest first, each only where the store still holds what
   * that step left. Restores are batched, a whole deleted subtree comes back
   * in one store operation, and flushed before any step that reads below a
   * pending restore, and before any check of foreign content.
   */
  private invertSteps(
    steps: readonly HistoryStep[],
    target: HistoryTarget,
    rules: InvertRules,
  ): boolean {
    let performed = false;
    this.overwrites = [];
    const decided = new Set<Timeline>();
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
          if (current === UNRESOLVED) continue;
          const timeline = this.timelines.get(stepKey(step));
          if (!timeline && leftNothing(step)) continue;
          const value = timeline
            ? this.timelineInversion(
                timeline,
                step,
                current,
                rules,
                index,
                decided,
              )
            : plainInversion(step, current);
          if (!timeline && !value)
            this.overwrites.push({ key: stepKey(step), value: current });
          if (!value) continue;
          target.writeProperty(step.entity, step.key, value.write);
          performed = true;
        } else if (step.kind === 'lifecycle') {
          if (step.before === null && step.after === null) continue;
          const current = target.currentInstance(step.entity);
          if (current === UNRESOLVED) continue;
          const holds =
            step.after === null
              ? current === null
              : current !== null &&
                target.sameInstance(current, step.after, step.entity);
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
    this.outsideWrites.clear();
    for (const entry of entries) releaseAll(entry.retained.splice(0));
    if (this.scope) {
      for (const entry of this.scope.detachedRedo) {
        releaseAll(entry.retained.splice(0));
        entries.push(entry);
      }
      this.scope.detachedRedo.length = 0;
      // The open action starts over on the empty stack: what it writes from
      // now on is one entry again, and a rollback takes only that back.
      this.scope.baselineUndoLength = 0;
      this.scope.entry = null;
      this.scope.entries.clear();
      this.scope.textRollback?.clear();
      this.scope.textTransfers?.clear();
    }
    // Nothing is left to undo or redo: no write timeline matters any more,
    // and history stops following the held actions' writes (they still land
    // as entries of their own).
    for (const held of this.openHolds.values()) {
      const entry = held();
      if (entry) entries.push(entry);
    }
    this.openHolds.clear();
    for (const { lineage } of entries) {
      lineage.retired = true;
      lineage.entry = null;
      lineage.timelines.clear();
    }
    if (this.peerHolds) {
      this.peerHolds.retired = true;
      this.peerHolds.timelines.clear();
      this.peerHolds = null;
    }
    this.timelines.clear();
    this.startedTimelines.clear();
    for (const lineage of this.firstWriters.values())
      lineage.firstWritten.clear();
    this.firstWriters.clear();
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
    return this.next('undo');
  }

  peekRedo(): HistoryEntry | undefined {
    return this.next('redo');
  }

  /** The newest entry an undo or redo does not pass over. */
  private next(kind: 'undo' | 'redo'): MutableEntry | undefined {
    const stack = kind === 'undo' ? this.undoStack : this.redoStack;
    for (let index = stack.length - 1; index >= 0; index -= 1)
      if (!this.overtaken(stack[index]!, kind)) return stack[index];
    return undefined;
  }

  /** Holds only effects, and none of them would change anything now. */
  private overtaken(entry: MutableEntry, kind: 'undo' | 'redo'): boolean {
    return (
      entry.steps.length === 0 &&
      entry.effects.length > 0 &&
      entry.effects.every((effect) => effect.replays?.(kind) === false)
    );
  }

  /** Entries newest last, for inspection. */
  undoEntries(): readonly HistoryEntry[] {
    return this.undoStack;
  }

  redoEntries(): readonly HistoryEntry[] {
    return this.redoStack;
  }

  /** How many write timelines history keeps (for tests and diagnostics). */
  get timelineCount(): number {
    return this.timelines.size;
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
    this.retireLineages(entries, false);
    const retained = entries.flatMap((entry) => entry.retained.splice(0));
    if (retained.length === 0) return;
    const carrier = this.undoStack[this.undoStack.length - 1];
    if (carrier) carrier.retained.push(...retained);
    else releaseAll(retained);
  }

  /** Entries leaving from the bottom of undo are older than everything left. */
  private trim(): void {
    if (this.scope !== null || this.undoStack.length <= this.limit) return;
    const removed = this.undoStack.splice(
      0,
      this.undoStack.length - this.limit,
    );
    for (const entry of removed) releaseAll(entry.retained.splice(0));
    this.retireLineages(removed, true);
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
    background = false,
  ): MutableEntry {
    const scope = forAction ? this.scope : null;
    const ownLabel = labelOf(origin);
    const lineage: Lineage = {
      active: true,
      background,
      retired: false,
      entry: null,
      timelines: new Set(),
      firstWritten: new Set(),
    };
    const entry: MutableEntry = {
      id: (nextEntryId += 1),
      label: ownLabel ?? scope?.label,
      origin: ownLabel !== undefined ? origin : scope?.origin,
      meta: new Map(),
      steps: [],
      effects: [],
      index: new Map(),
      localOnly: false,
      retained: [],
      lineage,
      madeIn: this.place(),
    };
    lineage.entry = entry;
    return entry;
  }

  /** Fold repeated writes to one property, entity or body at its first index. */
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
      if (existing.kind === 'property' && step.kind === 'property') {
        if (!historyValuesEqual(existing.after, step.before)) {
          // Another writer intervened. An equal write leaves their value alone.
          if (historyValuesEqual(step.before, step.after)) continue;
          // Overlapping actions have an ordered timeline. Otherwise the value
          // this write replaced is the only one this entry can restore.
          if (!this.timelines.has(key)) {
            entry.steps[at] = step;
            continue;
          }
        }
        // A step that so far stored only the value it found is no change of
        // its own either: the new write's `before` is the one to keep.
        entry.steps[at] = historyValuesEqual(existing.before, existing.after)
          ? step
          : { ...existing, after: step.after };
      } else if (existing.kind === 'lifecycle' && step.kind === 'lifecycle') {
        const continuous =
          step.before === null || existing.after === null
            ? step.before === existing.after
            : this.target.sameInstance(
                step.before,
                existing.after,
                step.entity,
              );
        // A different incarnation starts a new chain at the same path.
        entry.steps[at] = continuous
          ? { ...existing, after: step.after }
          : step;
      } else if (existing.kind === 'text' && step.kind === 'text')
        entry.steps[at] = {
          ...existing,
          change: this.mergeText(existing.change, step.change),
        };
    }
  }
}
