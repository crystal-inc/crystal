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
 * A held action ({@link HistoryManager.holdAction}) is background work kept
 * off both stacks until it lands as one new entry; an action open meanwhile
 * sees its writes as another writer's.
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
  /** Step index → the value a rollback restores instead of `before`: what
   * another tracked writer stored under the action's write. */
  rollbackBefore?: Map<number, unknown>;
  /** Property steps whose `before` was rebased across a sliced write. */
  slicedBefore?: Set<number>;
  /** The writes that rebased those steps: when they leave this entry
   * changing nothing, its effects go with their undo (see `pop`). */
  absorbedBy?: Set<MutableEntry>;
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
  /** Latest scope property writers that coalesced below the top of history. */
  propertyWriters?: Map<string, MutableEntry>;
  /** Property key → the entry that last wrote it during the scope, in time
   * (`null`: another writer's value). Stack order is not time order once a
   * sliced write lands below entries it wrote after. */
  lastWriters?: Map<string, MutableEntry | null>;
  /** Sliced writers that recorded changes during the scope, including holds. */
  slicedWriters?: Set<MutableEntry>;
  /** Steps that restore a different baseline if the scope rolls back. A
   * baseline across a sliced write is captured before the scope can write again. */
  overAction?: Map<MutableEntry, Map<string, { before: unknown } | null>>;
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
  /** Skip a rebased property when the sliced write already supplies its value. */
  readonly slicedBefore?: ReadonlySet<number>;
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
  /** Land the held steps as one new undo entry; false when there were none. */
  commit(): boolean;
  /** Drop the held steps: what was written stands outside history. */
  discard(): void;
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
  /** Sliced writes still held → the steps rebased past their values, put
   * back if the write is discarded and so never enters history. */
  private readonly heldRebases = new Map<
    MutableEntry,
    Array<{ entry: MutableEntry; at: number; before: unknown; rebased: unknown }>
  >();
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
      this.noteLastWriter(scope, dest, batch.steps);
    } else if (scope) {
      this.reachUnderOthers(scope, dest, batch.steps);
      this.noteLastWriter(scope, dest, batch.steps);
      const belowTop = dest !== this.undoStack.at(-1);
      for (const step of batch.steps) {
        if (step.kind === 'lifecycle' && step.after !== null)
          scope.created.add(entityPathKey(step.entity));
        else if (step.kind === 'property') {
          if (belowTop) (scope.propertyWriters ??= new Map()).set(stepKey(step), dest);
          else scope.propertyWriters?.delete(stepKey(step));
        }
      }
    }
    this.trim();
    return added;
  }

  private noteLastWriter(
    scope: HistoryScope,
    writer: MutableEntry | null,
    steps: readonly HistoryStep[],
  ): void {
    for (const step of steps)
      if (step.kind === 'property')
        (scope.lastWriters ??= new Map()).set(stepKey(step), writer);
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
    // Who wrote these keys last is unknown again.
    for (const step of batch.steps)
      if (step.kind === 'property') this.scope?.lastWriters?.delete(stepKey(step));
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
      this.appendSteps(entry, steps);
      if (batch.retention) entry.retained.push(batch.retention);
      return;
    }
    batch.retention?.release();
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
      if (step.kind === 'property')
        this.rebaseUndoEntries(step, scope.baselineUndoLength, 'foreign');
      this.rememberForeign(scope, step);
    }
    this.noteLastWriter(scope, null, steps);
  }

  private rebaseUndoEntries(
    step: PropertyStep,
    from: number,
    writer: 'foreign' | MutableEntry,
  ): void {
    const key = stepKey(step);
    if (writer === 'foreign') this.scope?.propertyWriters?.delete(key);
    for (let index = from; index < this.undoStack.length; index += 1) {
      const entry = this.undoStack[index]!;
      const at = entry.index.get(key);
      if (at === undefined) continue;
      const local = entry.steps[at]!;
      if (local.kind === 'property')
        entry.steps[at] = { ...local, before: step.after };
      // The new surviving value supplies the baseline for any later write.
      this.scope?.overAction?.get(entry)?.delete(key);
      if (writer === 'foreign') {
        entry.rollbackBefore?.delete(at);
        entry.slicedBefore?.delete(at);
      } else {
        (entry.slicedBefore ??= new Set()).add(at);
        (entry.absorbedBy ??= new Set()).add(writer);
      }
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
    reservedIndex?: number,
  ): void {
    if (reservedIndex !== undefined) (scope.slicedWriters ??= new Set()).add(own);
    for (const step of steps) {
      this.rememberForeign(scope, step);
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      scope.propertyWriters?.delete(key);
      let overwritesAction = false;
      let rebasedBySlice = false;
      // What the overwritten write's rollback restores, when it is not that
      // write's `before` (it reached under another writer's entry).
      let restoredByRollback: { before: unknown } | null = null;
      for (const entry of scope.entries) {
        const at = entry.index.get(key);
        if (at === undefined) continue;
        rebasedBySlice ||= entry.slicedBefore?.has(at) === true;
        const action = entry.steps[at]!;
        if (
          action.kind === 'property' &&
          historyValuesEqual(action.after, step.before)
        ) {
          overwritesAction = true;
          if (entry.rollbackBefore?.has(at))
            restoredByRollback = { before: entry.rollbackBefore.get(at) };
        }
        (entry.rollbackBefore ??= new Map()).set(at, step.after);
      }
      if (!overwritesAction) continue;
      const at = own.index.get(key)!;
      const merged = own.steps[at]!;
      // Once the action is rolled back, undoing the writer restores what
      // the action replaced. A slice starts at its reserved position, so
      // only unwind the older scope writes that produced its baseline.
      let rollbackBaseline: { before: unknown } | null = null;
      if (reservedIndex !== undefined) {
        // A slice that wrote the key before starts over the value it replaced
        // when that value stands below it (see `restartOverLowerWrites`).
        if (
          merged !== step &&
          !(merged.kind === 'property' && historyValuesEqual(merged.before, step.before))
        )
          continue;
        const before = this.beforeWithoutScope(
          scope,
          scope.baselineUndoLength,
          reservedIndex,
          key,
          step.before,
        );
        if (historyValuesEqual(before, step.before)) continue;
        rollbackBaseline = { before };
      } else {
        if (merged !== step && merged.kind === 'property') {
          // A coalesced tracked writer still undoes back to the scope's value.
          own.steps[at] = { ...merged, before: step.before };
          own.slicedBefore?.delete(at);
        }
        if (rebasedBySlice) {
          const index = this.undoStack.lastIndexOf(own);
          // Later writes can change the scope's `after` values before rollback.
          rollbackBaseline = {
            before: this.beforeWithoutScope(
              scope,
              scope.baselineUndoLength,
              index,
              key,
              step.before,
            ),
          };
        } else if (merged === step) rollbackBaseline = restoredByRollback;
      }
      const overAction = (scope.overAction ??= new Map());
      let keys = overAction.get(own);
      if (!keys) overAction.set(own, (keys = new Map()));
      keys.set(key, rollbackBaseline);
    }
  }

  /** `before`, unwound through the scope's writes in undo entries [from, to). */
  private beforeWithoutScope(
    scope: HistoryScope,
    from: number,
    to: number,
    key: string,
    before: unknown,
  ): unknown {
    // The bounds `Array#slice` would take, without copying the stack per step.
    const length = this.undoStack.length;
    const end = to < 0 ? Math.max(0, length + to) : Math.min(to, length);
    for (let index = end - 1; index >= from; index -= 1) {
      const entry = this.undoStack[index]!;
      const at = entry.index.get(key);
      if (at === undefined) continue;
      const previous = entry.steps[at]!;
      if (previous.kind !== 'property' || !historyValuesEqual(before, previous.after)) continue;
      if (!scope.entries.has(entry)) break;
      before = previous.before;
      // The sliced write survives the scope even if its entry is still held.
      if (entry.slicedBefore?.has(at)) break;
    }
    return before;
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
    if (from === 0) return;
    const above = this.entriesAbove(scope, own, from);
    if (above.length === 0) return;
    let aboveSet: Set<MutableEntry> | undefined;
    for (const step of steps) {
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      const at = own.index.get(key)!;
      if (own.steps[at] !== step) continue;
      // Only an entry above that wrote the value replaced here is reached under.
      let latest = scope.lastWriters?.get(key);
      if (latest === null) continue;
      if (latest && scope.entries.has(latest)) latest = undefined;
      if (latest && !(aboveSet ??= new Set(above)).has(latest)) continue;
      const rebased = this.rebaseUnderNewerWrites(step, key, above, scope.entries, latest);
      if (rebased === step) continue;
      own.steps[at] = rebased;
      (own.rollbackBefore ??= new Map()).set(at, step.before);
      for (const entry of above)
        if (entry.index.has(key))
          this.heldRebases.get(entry)?.push({ entry: own, at, before: step.before, rebased: (rebased as PropertyStep).before });
    }
  }

  /**
   * A sliced write writes a key again over a value an entry BELOW its
   * position wrote in between (an atomic action that started before the
   * slice and kept writing): undoing the slice restores that value, not the
   * one its first write replaced, which the entry below owns. A value from
   * an entry above it stays: undoing that entry first reveals the slice's.
   */
  private restartOverLowerWrites(
    held: MutableEntry,
    index: number,
    steps: readonly HistoryStep[],
  ): void {
    for (const step of steps) {
      if (step.kind !== 'property') continue;
      const key = stepKey(step);
      const at = held.index.get(key);
      if (at === undefined) continue;
      const written = held.steps[at]!;
      if (written.kind !== 'property' || historyValuesEqual(written.after, step.before)) continue;
      // `null`: another writer's value, which the slice simply replaced.
      const known = this.scope?.lastWriters?.get(key);
      const writer = known === undefined ? this.newestWriterOf(key, step.before) : known;
      if (!writer || writer === held) continue;
      const position = this.undoStack.lastIndexOf(writer);
      if (position < 0 || position >= index) continue;
      held.steps[at] = { ...written, before: step.before };
    }
  }

  /** The newest entry on the stack whose write of `key` left `value`: newer
   * entries may have written the key before it. */
  private newestWriterOf(key: string, value: unknown): MutableEntry | undefined {
    for (let index = this.undoStack.length - 1; index >= 0; index -= 1) {
      const entry = this.undoStack[index]!;
      const at = entry.index.get(key);
      if (at === undefined) continue;
      const step = entry.steps[at]!;
      if (step.kind === 'property' && historyValuesEqual(step.after, value)) return entry;
    }
    return undefined;
  }

  /**
   * The entries that will stand above `own` (at stack index `from - 1`),
   * in stack order: those on the stack, and the sliced writes still held,
   * which land above every entry older than their first write.
   */
  private entriesAbove(
    scope: HistoryScope,
    own: MutableEntry,
    from: number,
  ): MutableEntry[] {
    const above = this.undoStack.slice(from);
    for (const held of scope.slicedWriters ?? []) {
      if (held.id <= own.id || !this.heldRebases.has(held)) continue;
      const at = above.findIndex((entry) => entry.id > held.id);
      above.splice(at < 0 ? above.length : at, 0, held);
    }
    return above;
  }

  private rebaseUnderNewerWrites(
    step: HistoryStep,
    key: string,
    entries: readonly MutableEntry[],
    ignored?: ReadonlySet<MutableEntry>,
    latestWriter?: MutableEntry,
  ): HistoryStep {
    if (step.kind !== 'property') return step;
    let oldest: HistoryStep | undefined;
    let newest: HistoryStep | undefined;
    for (const entry of entries) {
      if (ignored?.has(entry)) continue;
      const other = entry.index.get(key);
      if (other === undefined) continue;
      oldest ??= entry.steps[other];
      newest = entry.steps[other];
    }
    if (latestWriter) newest = latestWriter.steps[latestWriter.index.get(key)!];
    return oldest?.kind === 'property' &&
      newest?.kind === 'property' &&
      historyValuesEqual(newest.after, step.before)
      ? { ...step, before: oldest.before }
      : step;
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
   * An action written over time in the background that enters history only
   * when it settles. A sliced write reserves its position on the first
   * recorded change. A background action lands on top when it commits.
   */
  holdAction(
    origin: unknown,
    placement: HeldHistoryPlacement = 'commit',
  ): HeldHistoryAction {
    let entry: MutableEntry | undefined;
    const retained: HistoryRetention[] = [];
    let scopeAtFirstWrite: HistoryScope | null = null;
    let open = true;
    const insertionIndex = () => {
      if (entry && placement === 'first-write') {
        const { id } = entry;
        if ((this.undoStack.at(-1)?.id ?? 0) > id)
          return this.undoStack.findIndex((other) => other.id > id);
      }
      return this.undoStack.length;
    };
    return {
      record: (batch) => {
        if (!open) {
          batch.retention?.release();
          return;
        }
        if (batch.retention) retained.push(batch.retention);
        if (batch.steps.length === 0) return;
        if (!entry) {
          entry = this.createEntry(origin, false);
          if (placement === 'first-write') {
            this.heldRebases.set(entry, []);
            scopeAtFirstWrite = this.scope;
            this.clearRedo();
            // These writes survive a scope rollback even while the entry is held.
            if (scopeAtFirstWrite)
              this.discard(scopeAtFirstWrite.detachedRedo.splice(0));
            this.stopCapturing();
          }
        }
        const index = insertionIndex();
        const heldEntry = entry;
        if (placement === 'first-write') this.restartOverLowerWrites(heldEntry, index, batch.steps);
        const above = index < this.undoStack.length ? this.undoStack.slice(index) : null;
        const steps = above
          ? batch.steps.map((step) => {
              const key = stepKey(step);
              if (heldEntry.index.has(key)) return step;
              const latestWriter = this.scope?.propertyWriters?.get(key);
              if (latestWriter && latestWriter.id < heldEntry.id) return step;
              return this.rebaseUnderNewerWrites(step, key, above, undefined, latestWriter);
            })
          : batch.steps;
        this.appendSteps(entry, steps);
        if (placement === 'first-write') {
          if (this.scope) {
            this.noteOtherWriter(this.scope, entry, steps, index);
            this.noteLastWriter(this.scope, entry, steps);
          }
          // A newer edit may continue across slices. Undoing that edit has
          // to reveal the latest value written underneath it by this action.
          if (index < this.undoStack.length) {
            for (const step of batch.steps)
              if (step.kind === 'property') this.rebaseUndoEntries(step, index, heldEntry);
          }
        } else this.observeForeign(batch.steps);
      },
      commit: () => {
        if (!open) return false;
        open = false;
        if (entry) this.heldRebases.delete(entry);
        if (!entry) {
          releaseAll(retained);
          return false;
        }
        const index = insertionIndex();
        if (placement === 'commit') {
          this.clearRedo();
          // Stamp commit-ordered entries here, so their ids follow stack order.
          const label = labelOf(origin);
          entry = {
            ...entry,
            id: ++nextEntryId,
            label,
            origin: label === undefined ? undefined : origin,
          };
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
        return true;
      },
      discard: () => {
        if (!open) return;
        open = false;
        if (entry) {
          this.scope?.overAction?.delete(entry);
          // Its writes stand outside history: undoing an entry rebased past
          // them stops at them again.
          for (const rebase of this.heldRebases.get(entry) ?? []) {
            const step = rebase.entry.steps[rebase.at];
            if (step?.kind === 'property' && historyValuesEqual(step.before, rebase.rebased))
              rebase.entry.steps[rebase.at] = { ...step, before: rebase.before };
          }
          this.heldRebases.delete(entry);
        }
        releaseAll(retained);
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
    this.rebaseRepeatedScopeWrites(scope);
    this.forgetRollback(scope);
    // Anything that left redo while the action ran is gone for good.
    this.discard(this.redoStack.splice(0));
    this.discard(scope.detachedRedo);
    this.trim();
  }

  private rebaseRepeatedScopeWrites(scope: HistoryScope): void {
    const { slicedWriters, propertyWriters } = scope;
    if (!slicedWriters || !propertyWriters) return;
    // Keys a sliced write also holds → the scope's latest write of each.
    const repeated = new Map<string, { writer: MutableEntry; latest: PropertyStep }>();
    for (const [key, writer] of propertyWriters) {
      let sliced = false;
      for (const entry of slicedWriters) if ((sliced = entry.index.has(key))) break;
      if (!sliced) continue;
      const latest = writer.steps[writer.index.get(key)!];
      if (latest?.kind === 'property') repeated.set(key, { writer, latest });
    }
    if (repeated.size === 0) return;
    const laterWrites = new Set([
      ...this.undoStack.slice(scope.baselineUndoLength),
      ...slicedWriters,
    ]);
    // The scope wrote this value again from a coalesced older entry. Equal
    // values in newer entries no longer represent the document's writer.
    const rebase = (entry: MutableEntry, index: number, key: string): void => {
      const { writer, latest } = repeated.get(key)!;
      if (entry.id <= writer.id) return;
      const olderValue = entry.steps[index]!;
      if (olderValue.kind !== 'property' || !historyValuesEqual(olderValue.after, latest.after)) return;
      entry.steps[index] = { ...olderValue, before: latest.after };
      (entry.slicedBefore ??= new Set()).add(index);
      (entry.absorbedBy ??= new Set()).add(writer);
    };
    // Walk whichever side is smaller: a sliced write can hold every node.
    for (const entry of laterWrites) {
      if (entry.index.size <= repeated.size) {
        for (const [key, index] of entry.index) if (repeated.has(key)) rebase(entry, index, key);
      } else {
        for (const key of repeated.keys()) {
          const index = entry.index.get(key);
          if (index !== undefined) rebase(entry, index, key);
        }
      }
    }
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
   * survived it, or over the eldest step's `before` for an ordinary scope. */
  private rebaseOverAction(
    scope: HistoryScope,
    entries: readonly MutableEntry[],
  ): void {
    for (const [own, keys] of scope.overAction ?? []) {
      for (const [key, baseline] of keys) {
        const at = own.index.get(key);
        if (at === undefined) continue;
        const step = own.steps[at]!;
        if (step.kind !== 'property') continue;
        if (baseline) {
          own.steps[at] = { ...step, before: baseline.before };
          continue;
        }
        if (own.slicedBefore?.has(at)) continue;
        const action = entries.find((entry) => entry.index.has(key));
        const original = action?.steps[action.index.get(key)!];
        if (original?.kind === 'property')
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
    scope.propertyWriters = undefined;
    scope.lastWriters = undefined;
    scope.slicedWriters = undefined;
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
   * - when a sliced write absorbed the entry's document change and that
   *   write's entry is the next one down, the two are one step: the effects
   *   run with its undo and the entry is reported popped first, so view
   *   sidecars see both;
   * - otherwise the entry is a step of its own that only runs its effects,
   *   as an entry holding nothing but effects always is.
   */
  private pop(
    kind: 'undo' | 'redo',
    target: HistoryTarget,
  ): HistoryEntry | null {
    const from = kind === 'undo' ? this.undoStack : this.redoStack;
    const to = kind === 'undo' ? this.redoStack : this.undoStack;
    const dead: MutableEntry[] = [];
    // Dead entries with effects, in pop order, riding with the next entry.
    const carried: MutableEntry[] = [];
    try {
      while (from.length > 0) {
        const entry = from.pop()!;
        const counterpart = this.createEntry(entry.origin);
        counterpart.label = entry.label;
        counterpart.origin = entry.origin;
        this.counterpart = counterpart;
        let performed: boolean;
        try {
          performed = this.invertSteps(entry.steps, target, {
            slicedBefore: entry.slicedBefore,
          });
        } catch (error) {
          // The entry is consumed either way; what it wrote stays recorded.
          counterpart.retained.unshift(...entry.retained);
          dead.push(counterpart);
          // Entries riding with it were not run: they stay where they were.
          from.push(...carried.reverse());
          throw error;
        } finally {
          this.counterpart = null;
        }
        const dropped = !entry.localOnly && !performed;
        if (dropped && entry.effects.length === 0) {
          if (carried.length === 0) {
            dead.push(entry, counterpart);
            continue;
          }
          // The write those entries ride with changes nothing either: it
          // stays for the next undo, and they are a step of their own.
          from.push(entry);
          return this.landStep(kind, carried.splice(0), null, to);
        }
        if (dropped) {
          const next = from.at(-1);
          if (next && entry.absorbedBy?.has(next)) {
            carried.push(entry);
            continue;
          }
          if (carried.length > 0) {
            from.push(entry);
            return this.landStep(kind, carried.splice(0), null, to);
          }
          // Its effects are all that is left of it.
          return this.landStep(kind, [entry], null, to);
        }
        counterpart.localOnly = entry.localOnly;
        return this.landStep(kind, [...carried.splice(0), entry], counterpart, to);
      }
      return null;
    } finally {
      this.discard(dead);
    }
  }

  /**
   * Land one undo / redo step made of `entries` (pop order, newest first for
   * undo): the last one performed its steps into `performer` (its
   * counterpart), or none did and the step only runs their effects.
   */
  private landStep(
    kind: 'undo' | 'redo',
    entries: readonly MutableEntry[],
    performer: MutableEntry | null,
    to: MutableEntry[],
  ): MutableEntry {
    const owner = entries.at(-1)!;
    const counterpart =
      performer ??
      Object.assign(this.createEntry(owner.origin), {
        label: owner.label,
        origin: owner.origin,
        localOnly: true,
      });
    // Effects in the order they were made: oldest action first.
    const ordered = kind === 'undo' ? [...entries].reverse() : entries;
    counterpart.effects =
      entries.length === 1
        ? owner.effects
        : ordered.flatMap((entry) => entry.effects);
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
            !historyValuesEqual(current, step.after) ||
            (rules.slicedBefore?.has(index) && historyValuesEqual(current, step.before))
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
    if (this.scope) {
      for (const entry of this.scope.detachedRedo)
        releaseAll(entry.retained.splice(0));
      this.scope.detachedRedo.length = 0;
    }
  }

  /** Release everything history holds; the manager is unusable afterwards. */
  destroy(): void {
    this.clear();
    this.heldRebases.clear();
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
    for (const entry of removed) releaseAll(entry.retained.splice(0));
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
