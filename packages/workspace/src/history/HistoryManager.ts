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
 * places on the stack do not tell (an action's entry is older than typing it
 * wrote over; a sliced agent write lands at its first write, below the edits
 * made between its parts). One `before` per entry cannot describe that, so
 * for every property written meanwhile history keeps the order of the writes
 * ({@link Timeline}): each entry's latest write, in time order, over the value
 * no entry can take back any more. Undoing or redoing an entry removes or
 * restores only its own writes; the property takes the newest remaining
 * write, or that base. Rolling an action back, or forgetting one taken back
 * outside history ({@link HistoryManager.forget}), removes its writes for good.
 * Writes outside history (a peer's, a discarded held action's, an entry
 * trimmed off the bottom) are permanent: one replaces the base and makes
 * every earlier write irrelevant, and a value the store holds that the
 * timeline does not expect is such a write ("theirs wins"). Timelines are
 * released with the entries they describe; one holding a single entry's
 * write is dropped when the last action settles, as that entry's own step
 * says the same. Properties without a timeline undo by their steps.
 *
 * Retention: a batch may carry store resources kept alive for a later undo
 * (removed content). They follow the action — an undone entry hands them to
 * its redo counterpart — and are released when it leaves history: trimmed
 * from the bottom of the stack or cleared. An entry discarded from the top
 * (redo invalidated, rolled back, found dead) hands them to the newest
 * remaining undo entry instead, because an OLDER entry may still name an
 * incarnation the store reaches through them; that entry outlives every
 * older one. The redo stack keeps {@link HISTORY_LIMIT} entries too; those
 * trimmed from its far end release theirs (see `trim`).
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
  /** The actions whose writes this entry undoes or redoes: its own, shared
   * with its counterparts (and with entries whose effects joined its step). */
  lineages: Lineage[];
  /** Landed in the background keeping the redo stack (`keepRedo`). */
  keptRedo: boolean;
}

/** One action's identity in the write timelines (see {@link Timeline}). */
interface Lineage {
  /** Its writes count: its entry is on the undo stack, or it is held. */
  active: boolean;
  /** A held action written in slices, which can absorb edits (see `pop`). */
  readonly sliced: boolean;
  /** A held action landed on commit (an agent turn, an import): an entry its
   * writes overwrote is undone as its own step (see `pop`). */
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
  readonly writes: Array<{ readonly lineage: Lineage; readonly value: unknown }>;
  /** Live lineages that wrote the property while it had this timeline,
   * including those a permanent write shadowed: their undo changes nothing
   * here. Any other lineage wrote it before the timeline began. */
  readonly seen: Set<Lineage>;
  /**
   * The value an action taken back outside history left, which the store may
   * hold until that takeback arrives (see {@link HistoryManager.forget}):
   * history expects it as well as the timeline's own value, until the
   * property is written again. The takeback reaches the store as an ordinary
   * user-authored row, with nothing telling it from a peer's write, so a peer
   * that restores exactly this value through writes history did not record
   * (none is recorded outside an atomic action) reads as the takeback still on
   * its way, and a later undo writes over it — the same limit as any write
   * outside history storing a value history expects (ABA). A recorded write
   * that leaves anything else settles the timeline, theirs winning.
   */
  pending?: { readonly value: unknown };
  /**
   * A writer outside history replaced the write of an action landed in the
   * background (`lineage`) with `value`; `base` and `writes` are what the
   * timeline held before. Kept until the property is written again, in case
   * it was that action's takeback ({@link HistoryManager.forget}).
   */
  overtaken?: {
    readonly lineage: Lineage;
    readonly value: unknown;
    readonly base: unknown;
    readonly writes: Timeline['writes'];
  };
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
  /** The lineages this inversion removes or restores (their `active` flips),
   * and the lineages that wrote step `index`: properties with a timeline
   * are decided by it. */
  readonly flip: ReadonlySet<Lineage>;
  readonly ownersOf: (index: number) => readonly Lineage[];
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

/** See {@link HistoryManager.holdAction}. */
export interface HeldHistoryAction {
  /** Hold one transaction's steps for the action. */
  record(batch: HistoryBatch): void;
  /**
   * Land the held steps as one new undo entry; false when there were none.
   * See {@link HeldCommitOptions}.
   */
  commit(options?: HeldCommitOptions): boolean;
  /** Drop the held steps: what was written stands outside history. */
  discard(): void;
}

export interface HeldCommitOptions {
  /**
   * An earlier held action this one continues (the same agent turn, landed
   * before its last writes came): while that action's entry is on the undo
   * stack and not undone, wherever it is, the steps join it, so the action
   * stays one step.
   */
  readonly continues?: HeldHistoryAction;
  /**
   * Leave the redo stack: the action landed in the background, and the
   * user's own undone edits stay redoable (the write timelines keep redoing
   * them exact).
   */
  readonly keepRedo?: boolean;
}

/** A sliced write keeps its first write's position. A background action
 * such as an import enters history when it commits. */
export type HeldHistoryPlacement = 'first-write' | 'commit';

export class HistoryManager {
  /** Origin of every store transaction this manager writes. */
  readonly origin: object = Object.freeze({ kind: 'history' });
  private undoStack: MutableEntry[] = [];
  private redoStack: MutableEntry[] = [];
  private lastChange = 0;
  private scope: HistoryScope | null = null;
  /** Collects the store's record of the writes an undo/redo is making. */
  private counterpart: MutableEntry | null = null;
  /** Property step key → its write timeline. */
  private readonly timelines = new Map<string, Timeline>();
  /** Held actions open (see `recording`) → the entry each writes into. */
  private readonly openHolds = new Map<object, () => MutableEntry | undefined>();
  /** Each held action → its lineage once it wrote, for `continues`. */
  private readonly heldLineages = new WeakMap<
    HeldHistoryAction,
    () => Lineage | undefined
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
    if (target) {
      this.noteWrites(target, batch.steps);
      this.appendSteps(target, batch.steps);
      if (batch.retention) target.retained.push(batch.retention);
      target.localOnly = false;
    } else {
      const entry = this.createEntry(batch.origin);
      this.noteWrites(entry, batch.steps);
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

  /** Fold a write completing an edit into the newest entry whose value it replaces. */
  recordFollowUp(batch: HistoryBatch): void {
    const steps = batch.steps.filter((step) => step.kind === 'property');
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
    this.noteForeign(batch.steps);
    this.observeForeign(batch.steps);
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
    const lineage = entry.lineages[0]!;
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
            held && !first ? this.startTimeline(key, undefined, step.before, lineage) : undefined;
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
          if (!this.holdsExpected(timeline, step.before))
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
      if (!this.holdsExpected(timeline, step.before))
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
          ? this.holdsExpected(timeline, step.after)
          : historyValuesEqual(step.before, step.after)
      ) {
        // Over the open action's own write it still re-bases a rollback:
        // that never writes past a peer's write made during the action.
        if (
          (!timeline || historyValuesEqual(step.after, this.timelineValue(timeline))) &&
          this.leftByOpenAction(key, timeline)
        )
          this.notePeerHold(key, timeline, step);
        continue;
      }
      if (!timeline) {
        // Over an action's write, it is newer than that write.
        const first = this.firstWriters.get(key);
        if (!first || first.retired) continue;
        timeline = this.startTimeline(key, first, step.before)!;
      }
      // Over the write of an action that landed in the background, it may be
      // that action's takeback, which the server sends as another writer's:
      // what it replaced is kept for {@link forget}.
      const over = this.backgroundCounting(timeline);
      const replaced = { base: timeline.base, writes: [...timeline.writes] };
      this.settleTimeline(timeline, step.after);
      if (over) timeline.overtaken = { lineage: over, value: step.after, ...replaced };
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
      sliced: false,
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
  private leftByOpenAction(key: string, timeline: Timeline | undefined): boolean {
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
   * were made — the undo stack bottom up, then the undone entries on the redo
   * stack, oldest (top) first — and last `first`'s when it is a held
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
      const lineage = entry.lineages[0]!;
      if (lineage.retired || lineage === writer || lineage === first) return;
      if (entry.lineages.some((other) => other === writer)) return;
      if (entry.index.has(key)) add(lineage);
    };
    for (const entry of this.undoStack) stacked(entry);
    for (let at = this.redoStack.length - 1; at >= 0; at -= 1)
      stacked(this.redoStack[at]!);
    if (first) add(first);
    if (writes.length === 0 && !first) return undefined;
    let from = writes.length - 1;
    while (from > 0 && historyValuesEqual(writes[from]!.under, writes[from - 1]!.value))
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
    timeline.pending = undefined;
    timeline.overtaken = undefined;
  }

  /**
   * Does the store holding `value` agree with the timeline: its own value,
   * or the value an action taken back outside history left until that
   * takeback arrives? Once the store shows the timeline's own value, the
   * takeback is in.
   */
  private holdsExpected(timeline: Timeline, value: unknown): boolean {
    if (historyValuesEqual(value, this.timelineValue(timeline))) {
      timeline.pending = undefined;
      return true;
    }
    return (
      timeline.pending !== undefined &&
      historyValuesEqual(value, timeline.pending.value)
    );
  }

  /** The action landed in the background whose write the timeline leaves. */
  private backgroundCounting(timeline: Timeline): Lineage | undefined {
    const at = this.countingWrite(timeline);
    const lineage = at < 0 ? undefined : timeline.writes[at]!.lineage;
    return lineage?.background && !lineage.retired ? lineage : undefined;
  }

  /**
   * `lineages` are being forgotten: a writer outside history that overtook
   * one's write, untouched since, may have been its takeback. Put back what
   * it replaced, so the action's write leaves the timeline as a rolled-back
   * one's; the store's value is then judged against what is left, theirs
   * winning where it differs.
   */
  private restoreOvertaken(timeline: Timeline, lineages: ReadonlySet<Lineage>): void {
    const overtaken = timeline.overtaken;
    if (
      !overtaken ||
      !lineages.has(overtaken.lineage) ||
      timeline.writes.length > 0 ||
      !historyValuesEqual(timeline.base, overtaken.value) ||
      overtaken.writes.some(({ lineage }) => lineage.retired)
    )
      return;
    timeline.overtaken = undefined;
    timeline.base = overtaken.base;
    timeline.writes.push(...overtaken.writes);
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
    // The store holds a write history follows: no takeback is owed any more.
    timeline.pending = undefined;
    timeline.overtaken = undefined;
    timeline.seen.add(lineage);
    lineage.timelines.add(timeline);
  }

  /** The write whose value the timeline leaves, with the lineages in
   * `flip` toggled (-1: the base). */
  private countingWrite(timeline: Timeline, flip?: ReadonlySet<Lineage>): number {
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
    const owners = rules.ownersOf(index);
    if (owners.some((lineage) => timeline.seen.has(lineage))) {
      decided.add(timeline);
      const next = this.writeValue(timeline, this.countingWrite(timeline, rules.flip));
      if (historyValuesEqual(next, current)) {
        // Nothing to write, but the way back reconsiders the property: what
        // it leaves then depends on which other writes still count.
        if (this.counterpart)
          this.appendSteps(this.counterpart, [{ ...step, before: current, after: current }]);
        return null;
      }
      if (this.holdsExpected(timeline, current)) {
        timeline.pending = undefined;
        return { write: next };
      }
      // A writer outside history wrote last: theirs wins, for good.
      this.settleTimeline(timeline, current);
      return null;
    }
    // The step's action wrote the property before the timeline began, so
    // its write is older than every listed one: it decides only when none
    // of those counts and the base is its value.
    const owner = owners[0];
    if (
      !owner ||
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
    this.placeWrite(timeline, owner, owner.active ? step.after : step.before, 'first');
    if (owner.active) timeline.base = step.before;
    return { write: step.before };
  }

  /** Timelines start while an atomic or held action is open. */
  private get recording(): boolean {
    return this.openHolds.size > 0 || this.scope !== null;
  }

  private endRecording(): void {
    if (this.recording) return;
    for (const lineage of this.firstWriters.values()) lineage.firstWritten.clear();
    this.firstWriters.clear();
    this.pruneTimelines();
  }

  private setActive(entries: readonly MutableEntry[], active: boolean): void {
    for (const entry of entries)
      for (const lineage of entry.lineages) lineage.active = active;
  }

  /**
   * The entries' actions left history. `permanent`: their writes stand for
   * good (trimmed off the bottom, a discarded held action); otherwise they
   * are gone (rolled back, redo dropped, found dead).
   */
  private retireLineages(entries: readonly MutableEntry[], permanent: boolean): void {
    for (const entry of entries)
      for (const lineage of entry.lineages) this.retireLineage(lineage, permanent);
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
      const at = timeline.writes.findIndex((write) => write.lineage === lineage);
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

  /**
   * Did a sliced write absorb `entry` — write after it a property it wrote —
   * so `entry`'s undo changes nothing while that write's does?
   */
  private absorbs(writer: MutableEntry, entry: MutableEntry): boolean {
    for (const lineage of entry.lineages) {
      for (const timeline of lineage.timelines) {
        const at = timeline.writes.findIndex((write) => write.lineage === lineage);
        if (at < 0) continue;
        for (let later = at + 1; later < timeline.writes.length; later += 1) {
          const other = timeline.writes[later]!.lineage;
          if (other.sliced && writer.lineages.includes(other)) return true;
        }
      }
    }
    return false;
  }

  /** Has an open held action written something `entry` wrote? */
  private heldActionOverwrote(entry: MutableEntry): boolean {
    for (const held of this.openHolds.values()) {
      const writer = held();
      if (!writer) continue;
      for (const key of entry.index.keys()) if (writer.index.has(key)) return true;
    }
    return false;
  }

  /** Did an action that landed in the background, still counting, write
   * after `entry` a property `entry` wrote? */
  private backgroundOverwrote(entry: MutableEntry): boolean {
    for (const lineage of entry.lineages)
      for (const timeline of lineage.timelines) {
        const at = timeline.writes.findIndex((write) => write.lineage === lineage);
        if (at < 0) continue;
        for (let later = at + 1; later < timeline.writes.length; later += 1) {
          const other = timeline.writes[later]!.lineage;
          if (other.background && other.active && !other.retired) return true;
        }
      }
    return false;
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
   * An action written over time in the background that enters history only
   * when it settles (an action open meanwhile sees its writes as another
   * writer's). `commit` lands them as one entry: on top of the stack, as if
   * the whole action were made at that moment, or for a sliced write
   * (`first-write`) at the position its first write reserved. While it is
   * open its writes take part in the write timelines, so undoing the edits
   * made between its parts removes only their writes. `discard` leaves its
   * writes standing outside history.
   */
  holdAction(
    origin: unknown,
    placement: HeldHistoryPlacement = 'commit',
  ): HeldHistoryAction {
    let entry: MutableEntry | undefined;
    const retained: HistoryRetention[] = [];
    let scopeAtFirstWrite: HistoryScope | null = null;
    let open = true;
    const hold = {};
    this.openHolds.set(hold, () => entry);
    const settle = () => {
      open = false;
      this.openHolds.delete(hold);
    };
    const insertionIndex = () => {
      if (entry && placement === 'first-write') {
        const { id } = entry;
        if ((this.undoStack.at(-1)?.id ?? 0) > id)
          return this.undoStack.findIndex((other) => other.id > id);
      }
      return this.undoStack.length;
    };
    const action: HeldHistoryAction = {
      record: (batch) => {
        if (!open) {
          batch.retention?.release();
          return;
        }
        if (batch.retention) retained.push(batch.retention);
        if (batch.steps.length === 0) return;
        if (!entry) {
          entry = this.createEntry(
            origin,
            false,
            placement === 'first-write',
            placement === 'commit',
          );
          // History was cleared since the hold began: it no longer follows it.
          if (!this.openHolds.has(hold)) entry.lineages[0]!.retired = true;
          if (placement === 'first-write') {
            scopeAtFirstWrite = this.scope;
            this.clearRedo();
            // These writes survive a scope rollback even while the entry is held.
            if (scopeAtFirstWrite)
              this.discard(scopeAtFirstWrite.detachedRedo.splice(0));
            this.stopCapturing();
          }
        }
        this.observeForeign(batch.steps);
        this.noteWrites(entry, batch.steps, true);
        this.appendSteps(entry, batch.steps);
      },
      commit: (options) => {
        if (!open) return false;
        settle();
        if (!entry) {
          releaseAll(retained);
          this.endRecording();
          return false;
        }
        const continued =
          options?.continues && this.heldLineages.get(options.continues)?.();
        const into =
          continued?.active && !continued.retired ? continued.entry : null;
        if (placement === 'commit' && into && this.undoStack.includes(into)) {
          if (!options?.keepRedo) this.clearRedo();
          into.keptRedo &&= !!options?.keepRedo;
          this.joinEntry(into, entry, retained);
          this.endRecording();
          return true;
        }
        const index = insertionIndex();
        if (placement === 'commit') {
          if (!options?.keepRedo) this.clearRedo();
          // Stamp commit-ordered entries here, so their ids follow stack order.
          const label = labelOf(origin);
          entry = {
            ...entry,
            id: ++nextEntryId,
            label,
            origin: label === undefined ? undefined : origin,
            keptRedo: !!options?.keepRedo,
          };
          for (const lineage of entry.lineages) lineage.entry = entry;
          if (this.scope) this.scope.otherLastChange = 0;
          else this.lastChange = 0;
        } else if (
          this.scope &&
          this.scope !== scopeAtFirstWrite &&
          index <= this.scope.baselineUndoLength
        ) {
          // An atomic action opened after this write. Its previously visible
          // baseline now includes this entry.
          this.scope.baselineUndoLength += 1;
        }
        entry.retained.push(...retained);
        this.undoStack.splice(index, 0, entry);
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
    this.heldLineages.set(action, () => entry?.lineages[0]);
    return action;
  }

  /** The entry `held` landed in, wherever it is now (undefined once it left history). */
  heldEntry(held: HeldHistoryAction): HistoryEntry | undefined {
    return this.heldLineages.get(held)?.()?.entry ?? undefined;
  }

  /** {@link forget} the entry `held` landed in, wherever it is now. */
  forgetHeld(held: HeldHistoryAction): boolean {
    const entry = this.heldLineages.get(held)?.()?.entry;
    return entry ? this.forget(entry) : false;
  }

  /**
   * Take `entry` out of history (undo or redo stack): its action was taken
   * back outside history (an agent turn the server undid), so neither undo
   * nor redo is its to do any more. Its writes leave the write timelines as
   * a rolled-back action's do: what the other entries wrote to the same
   * properties decides what undoing them leaves, never this action's value.
   * Properties only other entries' steps share with it get a timeline first,
   * so a later edit over its write undoes to what was there before it.
   *
   * The takeback reaches the store as another writer's write, before or
   * after this call: until the property is written again, history also
   * expects the value this action left where its write was the one counting
   * ({@link Timeline.pending}), so the order does not matter to history. It
   * does not decide the stored value: a local write made before the takeback
   * arrived (an undo of the user's own edit over this action's value) is
   * concurrent with it, and the store settles that pair by its own rule for
   * concurrent writes, as with any peer's. False when it is on neither stack.
   */
  forget(entry: HistoryEntry): boolean {
    const mutable = entry as MutableEntry;
    const scope = this.scope;
    for (const stack of [this.undoStack, this.redoStack, scope?.detachedRedo ?? []]) {
      const at = stack.indexOf(mutable);
      if (at < 0) continue;
      this.followSharedProperties(mutable);
      stack.splice(at, 1);
      if (stack === this.undoStack && scope && at < scope.baselineUndoLength)
        scope.baselineUndoLength -= 1;
      const own = new Set(mutable.lineages);
      for (const lineage of own)
        for (const timeline of lineage.timelines) {
          this.restoreOvertaken(timeline, own);
          const counting = this.countingWrite(timeline);
          const write = counting < 0 ? undefined : timeline.writes[counting]!;
          if (write && own.has(write.lineage))
            timeline.pending = { value: write.value };
        }
      this.retireLineages([mutable], false);
      const retained = mutable.retained.splice(0);
      const carrier = this.undoStack.at(-1);
      if (carrier) carrier.retained.push(...retained);
      else releaseAll(retained);
      if (!this.recording) this.pruneTimelines();
      return true;
    }
    return false;
  }

  /** Start a timeline for every property `entry` and another stacked entry
   * both wrote that has none yet (see {@link startTimeline}). */
  private followSharedProperties(entry: MutableEntry): void {
    const shared = new Set<string>();
    for (const other of [...this.undoStack, ...this.redoStack]) {
      if (other === entry || other.lineages[0]!.retired) continue;
      const [few, many] =
        other.index.size < entry.index.size
          ? [other.index, entry.index]
          : [entry.index, other.index];
      for (const [key, at] of few)
        if (many.has(key) && !this.timelines.has(key)) {
          const step = (few === entry.index ? entry : other).steps[at];
          if (step?.kind === 'property') shared.add(key);
        }
    }
    for (const key of shared) this.startTimeline(key, undefined, undefined);
  }

  /** `later` continues `into`: one step from now on, undone and redone together. */
  private joinEntry(
    into: MutableEntry,
    later: MutableEntry,
    retained: readonly HistoryRetention[],
  ): void {
    this.appendSteps(into, later.steps);
    into.effects.push(...later.effects);
    into.retained.push(...later.retained, ...retained);
    into.localOnly &&= later.localOnly;
    into.lineages = [...into.lineages, ...later.lineages];
    for (const lineage of later.lineages) lineage.entry = into;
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
    this.settlePeerHolds(false);
    // Anything that left redo while the action ran is gone for good.
    this.discard(this.redoStack.splice(0));
    this.discard(scope.detachedRedo);
    this.trim();
    this.endRecording();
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
        const steps = entries.flatMap((entry) => entry.steps);
        const owners = entries.flatMap((entry) =>
          entry.steps.map(() => entry.lineages),
        );
        this.invertSteps(steps, target, {
          keeps: (entity) => this.foreignContentLives(scope, entity, target),
          flip: new Set(entries.flatMap((entry) => entry.lineages)),
          ownersOf: (index) => owners[index]!,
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
      this.discard(this.redoStack.splice(0));
      // Another writer's entries stay: redo no longer follows the state,
      // so it is invalidated as a commit would. An action that landed in
      // the background keeping redo is no such writer: it never takes redo.
      if (others.some((entry) => !entry.keptRedo)) this.discard(scope.detachedRedo);
      else this.redoStack = [...scope.detachedRedo];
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

  /**
   * Undo (or redo) the newest entry that still does something. An entry that
   * changes nothing is dropped and the next one tried, with one exception
   * for its local effects (editing target, amendments), which belong to that
   * entry's own step:
   *
   * - when a sliced write absorbed the entry's document change (wrote its
   *   properties after it) and that write's entry is the next one down, the
   *   two are one step: the effects run with its undo and the entry is
   *   reported popped first, so view sidecars see both;
   * - otherwise the entry is a step of its own that only runs its effects,
   *   as an entry holding nothing but effects always is.
   *
   * An entry an open held action has written over (an agent turn still
   * running) is not dropped either, effects or not: the step is consumed as
   * that entry's own, changing nothing while the held action's writes count,
   * rather than reaching past it to an older, unrelated entry. Once the held
   * action lands, its write timelines decide what undoing either leaves.
   */
  private pop(
    kind: 'undo' | 'redo',
    target: HistoryTarget,
  ): HistoryEntry | null {
    const from = kind === 'undo' ? this.undoStack : this.redoStack;
    const to = kind === 'undo' ? this.redoStack : this.undoStack;
    const active = kind === 'redo';
    const dead: MutableEntry[] = [];
    // Dead entries with effects, in pop order, riding with the next entry.
    const carried: MutableEntry[] = [];
    const counterparts = new Map<MutableEntry, MutableEntry>();
    // Entries that stay where they were, for the next undo.
    const restore = (...entries: MutableEntry[]) => {
      this.setActive(entries, !active);
      from.push(...entries);
    };
    const land = (entries: MutableEntry[], performed: boolean) =>
      this.landStep(
        kind,
        entries.map((entry) => ({ entry, counterpart: counterparts.get(entry)! })),
        performed,
        to,
      );
    try {
      while (from.length > 0) {
        const entry = from.pop()!;
        const counterpart = this.createEntry(entry.origin);
        counterpart.label = entry.label;
        counterpart.origin = entry.origin;
        counterpart.lineages = entry.lineages;
        counterparts.set(entry, counterpart);
        this.counterpart = counterpart;
        let performed: boolean;
        try {
          performed = this.invertSteps(entry.steps, target, {
            flip: new Set(entry.lineages),
            ownersOf: () => entry.lineages,
          });
        } catch (error) {
          // The entry is consumed either way; what it wrote stays recorded.
          counterpart.retained.unshift(...entry.retained);
          dead.push(counterpart);
          // Entries riding with it were not run: they stay where they were.
          restore(...carried.reverse());
          throw error;
        } finally {
          this.counterpart = null;
        }
        // The next entry's inversion sees this one's writes gone (back).
        this.setActive([entry], active);
        const dropped = !entry.localOnly && !performed;
        // An action still being written (a held one) overwrote what the entry
        // wrote: the step is the entry's own and does not reach past it.
        const shadowed =
          dropped &&
          (this.heldActionOverwrote(entry) ||
            this.backgroundOverwrote(entry));
        if (dropped && !shadowed && entry.effects.length === 0) {
          if (carried.length === 0) {
            // Gone now, not once the step lands: the next entry's inversion
            // must not count a dropped redo's writes.
            this.retireLineages([entry], false);
            dead.push(entry, counterpart);
            continue;
          }
          // The write those entries ride with changes nothing either: it
          // stays for the next undo, and they are a step of their own.
          restore(entry);
          return land(carried.splice(0), false);
        }
        if (dropped) {
          const next = from.at(-1);
          if (kind === 'undo' && next && this.absorbs(next, entry)) {
            carried.push(entry);
            continue;
          }
          if (carried.length > 0) {
            restore(entry);
            return land(carried.splice(0), false);
          }
          // Its effects are all that is left of it.
          return land([entry], false);
        }
        return land([...carried.splice(0), entry], true);
      }
      return null;
    } finally {
      this.discard(dead);
    }
  }

  /**
   * Land one undo / redo step made of `landed` entries (pop order, newest
   * first for undo) with the counterparts their inversion recorded: the last
   * one `performed` its steps, or none did and the step only runs their
   * effects. The step's counterpart is the last one's, holding every write
   * made and every property to reconsider on the way back.
   */
  private landStep(
    kind: 'undo' | 'redo',
    landed: readonly { entry: MutableEntry; counterpart: MutableEntry }[],
    performed: boolean,
    to: MutableEntry[],
  ): MutableEntry {
    const entries = landed.map(({ entry }) => entry);
    const owner = entries.at(-1)!;
    const counterpart = landed.at(-1)!.counterpart;
    counterpart.localOnly = performed ? owner.localOnly : true;
    for (const other of landed.slice(0, -1)) {
      this.appendSteps(counterpart, other.counterpart.steps);
      counterpart.retained.push(...other.counterpart.retained);
    }
    // Effects in the order they were made: oldest action first.
    const ordered = kind === 'undo' ? [...entries].reverse() : entries;
    counterpart.effects =
      entries.length === 1
        ? owner.effects
        : ordered.flatMap((entry) => entry.effects);
    // One step from now on: its actions are undone and redone together.
    counterpart.lineages =
      entries.length === 1
        ? owner.lineages
        : ordered.flatMap((entry) => entry.lineages);
    for (const lineage of counterpart.lineages) lineage.entry = counterpart;
    for (const entry of entries) counterpart.retained.unshift(...entry.retained);
    to.push(counterpart);
    if (kind === 'undo') this.lastChange = 0;
    this.emit('added', {
      entry: counterpart,
      origin: this,
      type: kind === 'undo' ? 'redo' : 'undo',
    });
    this.trim();
    const failure = this.runEffects(counterpart.effects, kind);
    for (const entry of entries)
      this.emit('popped', { entry, origin: this, type: kind });
    if (failure) throw failure.error;
    return owner;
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
          const value = timeline
            ? this.timelineInversion(timeline, step, current, rules, index, decided)
            : historyValuesEqual(current, step.after)
              ? { write: step.before }
              : null;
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
    }
    // Nothing is left to undo or redo: no write timeline matters any more,
    // and history stops following the held actions' writes (they still land
    // as entries of their own).
    for (const held of this.openHolds.values()) {
      const entry = held();
      if (entry) entries.push(entry);
    }
    this.openHolds.clear();
    for (const entry of entries)
      for (const lineage of entry.lineages) {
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
    for (const lineage of this.firstWriters.values()) lineage.firstWritten.clear();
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
    this.retireLineages(entries, false);
    const retained = entries.flatMap((entry) => entry.retained.splice(0));
    if (retained.length === 0) return;
    const carrier = this.undoStack[this.undoStack.length - 1];
    if (carrier) carrier.retained.push(...retained);
    else releaseAll(retained);
  }

  /**
   * Entries leaving from the bottom of the undo stack are older than
   * everything left. The redo stack is bounded the same way, from its far
   * end, since a landing in the background keeps it (`keepRedo`): those are
   * the undone actions redo reaches last. What they keep alive is content
   * only their own redo would bring back — the content their action removed
   * came back with its undo, and what that undo removed nothing older ever
   * wrote — so it is released rather than handed down.
   */
  private trim(): void {
    if (this.scope !== null) return;
    if (this.redoStack.length > this.limit) {
      const removed = this.redoStack.splice(0, this.redoStack.length - this.limit);
      for (const entry of removed) {
        releaseAll(entry.retained.splice(0));
        // A lineage is carried by one entry at a time (a join moves it, an undo
        // hands it to the counterpart): only those this entry carries go.
        for (const lineage of entry.lineages)
          if (lineage.entry === entry) this.retireLineage(lineage, false);
      }
    }
    if (this.undoStack.length <= this.limit) return;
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
    sliced = false,
    background = false,
  ): MutableEntry {
    const scope = forAction ? this.scope : null;
    const ownLabel = labelOf(origin);
    const lineage: Lineage = {
      active: true,
      sliced,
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
      lineages: [lineage],
      keptRedo: false,
    };
    lineage.entry = entry;
    return entry;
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
      if (existing.kind === 'property' && step.kind === 'property') {
        // Storing the value another writer left since is no change of this
        // entry's: folding it in would claim that writer's change.
        if (
          historyValuesEqual(step.before, step.after) &&
          !historyValuesEqual(existing.after, step.before)
        )
          continue;
        // A step that so far stored only the value it found is no change of
        // its own either: the new write's `before` is the one to keep.
        entry.steps[at] = historyValuesEqual(existing.before, existing.after)
          ? step
          : { ...existing, after: step.after };
      }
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
