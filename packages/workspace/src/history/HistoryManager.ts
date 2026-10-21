/**
 * Document history that does not depend on how the document is stored.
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
 * Grouping matches the shipped behaviour: consecutive tracked writes within
 * {@link CAPTURE_TIMEOUT} of each other share an entry unless
 * {@link stopCapturing} closed it; an atomic action detaches the redo branch
 * until its outcome is known; the undo stack keeps {@link HISTORY_LIMIT}
 * entries.
 *
 * Two modes:
 * - `shadow` — records next to `Y.UndoManager`, which still performs undo.
 *   Entries are linked to the manager's stack items and the stacks are kept
 *   in step with the manager's, so every action is recorded both ways and
 *   grouping disagreements are counted in {@link diagnostics}.
 * - `drive` — this manager performs undo and redo through a
 *   {@link HistoryTarget}. Not enabled in production yet.
 */

import {
  UNRESOLVED,
  entityPathKey,
  historyValuesEqual,
  type HistoryBatch,
  type EntityInstance,
  type HistoryEntityPath,
  type HistoryStep,
  type HistoryTarget,
  type InstanceRestore,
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
  /** The `Y.UndoManager` stack item this entry shadows (shadow mode). */
  link: object | null;
  /** Holds only effects: popping it always counts as a change. */
  localOnly: boolean;
}

export interface HistoryScope {
  readonly label: string | undefined;
  readonly origin: unknown;
  readonly baselineUndoLength: number;
  readonly detachedRedo: MutableEntry[];
  settled: boolean;
}

export type HistoryEvent = {
  readonly entry: HistoryEntry;
  readonly origin: unknown;
  readonly type: 'undo' | 'redo';
};

type HistoryListener = (event: HistoryEvent) => void;

export interface HistoryDiagnostics {
  /** Times this manager grouped a write differently from `Y.UndoManager`. */
  groupingMismatches: number;
  /** Shadow entries that had no counterpart in `Y.UndoManager`'s stacks. */
  unlinkedEntries: number;
  /**
   * Undo / redo actions where `Y.UndoManager` decided a step differently
   * from this manager's rule (see {@link HistoryManager.predict}). Expected
   * and intended: the manager judges the store's STATE ("it still holds
   * what this step left"), Yjs judges item HISTORY. They differ when another
   * writer stored the same value; when an earlier undo had restored another
   * writer's value (Yjs then treats it as its own and overwrites it); and
   * when an entity id was re-created and that re-creation undone (Yjs then
   * refuses to restore the original entity).
   */
  ruleDifferences: number;
  /** Transactions the store failed to report (shadow mode swallows them). */
  captureFailures: number;
}

/** What this manager would do with one step, judged before it acts. */
export type StepPrediction =
  | {
      readonly kind: 'property';
      readonly entity: HistoryEntityPath;
      readonly key: string;
      readonly current: unknown;
      readonly writes: boolean;
      readonly before: unknown;
    }
  | {
      readonly kind: 'lifecycle';
      readonly entity: HistoryEntityPath;
      readonly writes: boolean;
      readonly before: EntityInstance | null;
    };

export interface HistoryManagerOptions {
  readonly mergeText: TextChangeMerger;
  readonly now?: () => number;
  readonly captureTimeout?: number;
  readonly limit?: number;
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

export class HistoryManager {
  /** Origin of every store transaction this manager writes. */
  readonly origin: object = Object.freeze({ kind: 'history' });
  readonly diagnostics: HistoryDiagnostics = {
    groupingMismatches: 0,
    unlinkedEntries: 0,
    ruleDifferences: 0,
    captureFailures: 0,
  };
  private undoStack: MutableEntry[] = [];
  private redoStack: MutableEntry[] = [];
  private lastChange = 0;
  private scope: HistoryScope | null = null;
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
  recordTracked(batch: HistoryBatch, link: object | null = null): boolean {
    this.clearRedo();
    const now = this.now();
    const top = this.undoStack[this.undoStack.length - 1];
    let added = false;
    if (top && this.lastChange > 0 && now - this.lastChange < this.captureTimeout) {
      this.appendSteps(top, batch.steps);
      top.localOnly = false;
    } else {
      const entry = this.createEntry(batch.origin);
      this.appendSteps(entry, batch.steps);
      entry.link = link;
      this.undoStack.push(entry);
      added = true;
      this.emit('added', { entry, origin: batch.origin, type: 'undo' });
    }
    this.lastChange = now;
    this.trim();
    return added;
  }

  /** Record a transaction made by an undo/redo in progress (its counterpart). */
  recordHistory(batch: HistoryBatch): void {
    if (this.counterpart) this.appendSteps(this.counterpart, batch.steps);
  }

  /** Close the open entry: the next tracked write starts a new one. */
  stopCapturing(): void {
    this.lastChange = 0;
  }

  /**
   * Attach an already-applied change outside the document to history. Joins
   * the entry a tracked write made now would join; otherwise opens an entry
   * of its own (which a following write in the capture window then joins).
   */
  recordLocalEffect(
    effect: HistoryEffect,
    origin: unknown,
    link: object | null = null,
  ): boolean {
    const now = this.now();
    const scope = this.scope;
    const top = this.undoStack[this.undoStack.length - 1];
    const joinsTop = scope
      ? this.undoStack.length > scope.baselineUndoLength
      : this.lastChange > 0 && now - this.lastChange < this.captureTimeout;
    if (top && joinsTop) {
      top.effects.push(effect);
      return false;
    }
    if (!scope) this.clearRedo();
    const entry = this.createEntry(origin);
    entry.localOnly = true;
    entry.effects.push(effect);
    entry.link = link;
    this.undoStack.push(entry);
    this.lastChange = now;
    this.emit('added', { entry, origin, type: 'undo' });
    return true;
  }

  /** Attach a late, already-applied amendment to the entry `origin` wrote. */
  amend(origin: unknown, amendment: HistoryEffect): boolean {
    const matches = this.undoStack.filter((entry) => entry.origin === origin);
    if (matches.length !== 1) return false;
    matches[0]!.effects.push(amendment);
    return true;
  }

  // --- atomic actions ----------------------------------------------------

  /** Detach redo for one atomic action until it commits or rolls back. */
  beginScope(label: string | undefined, origin: unknown): HistoryScope {
    const scope: HistoryScope = {
      label,
      origin,
      baselineUndoLength: this.undoStack.length,
      detachedRedo: this.redoStack.splice(0),
      settled: false,
    };
    this.scope = scope;
    return scope;
  }

  /** A committed action invalidates the detached redo branch. */
  commitScope(scope: HistoryScope): void {
    this.settle(scope);
    this.redoStack = [];
  }

  /** A rolled-back action restores the detached redo branch. */
  rollbackScope(scope: HistoryScope): void {
    this.settle(scope);
    this.redoStack = [...scope.detachedRedo];
  }

  get activeScope(): HistoryScope | null {
    return this.scope;
  }

  private settle(scope: HistoryScope): void {
    if (scope.settled) throw new Error('History scope is already settled');
    scope.settled = true;
    if (this.scope === scope) this.scope = null;
    this.trim();
  }

  // --- undo / redo (drive mode) ------------------------------------------

  /** Undo the newest entry that still changes something. */
  undo(target: HistoryTarget): HistoryEntry | null {
    return this.pop('undo', target);
  }

  redo(target: HistoryTarget): HistoryEntry | null {
    return this.pop('redo', target);
  }

  private pop(kind: 'undo' | 'redo', target: HistoryTarget): HistoryEntry | null {
    const from = kind === 'undo' ? this.undoStack : this.redoStack;
    const to = kind === 'undo' ? this.redoStack : this.undoStack;
    while (from.length > 0) {
      const entry = from.pop()!;
      const counterpart = this.createEntry(entry.origin);
      counterpart.label = entry.label;
      counterpart.origin = entry.origin;
      counterpart.effects = entry.effects;
      this.counterpart = counterpart;
      let performed: boolean;
      try {
        performed = this.invert(entry, target);
      } finally {
        this.counterpart = null;
      }
      if (!entry.localOnly && !performed) continue;
      counterpart.localOnly = entry.localOnly;
      to.push(counterpart);
      if (kind === 'undo') this.lastChange = 0;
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
  }

  /**
   * Invert `entry`'s steps, newest first, each only where the store still
   * holds what that step left. Restores are batched — a whole deleted
   * subtree comes back in one store operation — and flushed before any step
   * that reads below a pending restore.
   */
  private invert(entry: MutableEntry, target: HistoryTarget): boolean {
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
          if (pendingKeys.has(entityPathKey(entity.slice(0, length)))) return true;
        return false;
      };
      for (let index = entry.steps.length - 1; index >= 0; index -= 1) {
        const step = entry.steps[index]!;
        if (underPending(step.entity)) flush();
        if (step.kind === 'property') {
          const current = target.readProperty(step.entity, step.key);
          if (current === UNRESOLVED || !historyValuesEqual(current, step.after))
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

  // --- shadow mode -------------------------------------------------------

  /** Shadow: start collecting the writes `Y.UndoManager` is about to make. */
  beginMirror(): void {
    this.counterpart = this.createEntry(undefined);
  }

  /**
   * Shadow: `Y.UndoManager` has finished one undo/redo. `popped` is its stack
   * item that was undone (or `null` when it found nothing live), `added` the
   * counterpart it pushed. The stacks are re-aligned with the manager's.
   */
  endMirror(
    kind: 'undo' | 'redo',
    popped: object | null,
    added: object | null,
    undoItems: readonly object[],
    redoItems: readonly object[],
  ): void {
    const counterpart = this.counterpart;
    this.counterpart = null;
    // As in drive mode: the next write after an undo opens its own entry.
    if (kind === 'undo' && popped !== null) this.lastChange = 0;
    const source =
      popped === null
        ? undefined
        : [...this.undoStack, ...this.redoStack].find(
            (entry) => entry.link === popped,
          );
    if (counterpart && source && added) {
      counterpart.label = source.label;
      counterpart.origin = source.origin;
      counterpart.effects = source.effects;
      counterpart.localOnly = source.localOnly;
      counterpart.link = added;
    }
    this.syncWith(undoItems, redoItems, counterpart);
  }

  /** Shadow: the manager tagged its item with a label later. */
  relabelLinked(link: object, label: string): void {
    for (const entry of this.undoStack)
      if (entry.link === link) entry.label = label;
  }

  /** Shadow: keep exactly the entries linked to the manager's stacks. */
  syncWith(
    undoItems: readonly object[],
    redoItems: readonly object[],
    extra: MutableEntry | null = null,
  ): void {
    const byLink = new Map<object, MutableEntry>();
    for (const entry of [...this.undoStack, ...this.redoStack])
      if (entry.link) byLink.set(entry.link, entry);
    if (extra?.link) byLink.set(extra.link, extra);
    const pick = (items: readonly object[]) => {
      const entries: MutableEntry[] = [];
      for (const item of items) {
        const entry = byLink.get(item);
        if (entry) entries.push(entry);
        else this.diagnostics.unlinkedEntries += 1;
      }
      return entries;
    };
    this.undoStack = pick(undoItems);
    this.redoStack = pick(redoItems);
  }

  /**
   * Shadow: how this manager would treat `entry`'s steps against the store
   * as it is now. Only steps on entities that exist now are judged; the rest
   * depend on restores the entry itself makes.
   */
  predict(entry: HistoryEntry, target: HistoryTarget): StepPrediction[] {
    const predictions: StepPrediction[] = [];
    for (const step of entry.steps) {
      if (step.kind === 'property') {
        const current = target.readProperty(step.entity, step.key);
        if (current === UNRESOLVED) continue;
        predictions.push({
          kind: 'property',
          entity: step.entity,
          key: step.key,
          current,
          writes: historyValuesEqual(current, step.after),
          before: step.before,
        });
      } else if (step.kind === 'lifecycle') {
        if (step.before === null && step.after === null) continue;
        const current = target.currentInstance(step.entity);
        if (current === UNRESOLVED) continue;
        const holds =
          step.after === null
            ? current === null
            : current !== null && target.sameInstance(current, step.after);
        predictions.push({
          kind: 'lifecycle',
          entity: step.entity,
          writes: holds,
          before: step.before,
        });
      }
    }
    return predictions;
  }

  /**
   * Shadow: after `Y.UndoManager` acted, did it treat every predicted step
   * as this manager would have? `undone` is whether it undid the predicted
   * entry (rather than skipping it as dead).
   */
  checkPrediction(
    predictions: readonly StepPrediction[],
    undone: boolean,
    target: HistoryTarget,
  ): void {
    if (!undone) {
      if (predictions.some((prediction) => prediction.writes))
        this.diagnostics.ruleDifferences += 1;
      return;
    }
    for (const prediction of predictions) {
      if (!this.agrees(prediction, target)) {
        this.diagnostics.ruleDifferences += 1;
        return;
      }
    }
  }

  private agrees(prediction: StepPrediction, target: HistoryTarget): boolean {
    if (prediction.kind === 'property') {
      const now = target.readProperty(prediction.entity, prediction.key);
      // Gone with an entity the same entry removed: nothing to compare.
      if (now === UNRESOLVED) return true;
      return historyValuesEqual(
        now,
        prediction.writes ? prediction.before : prediction.current,
      );
    }
    if (!prediction.writes) return true;
    const now = target.currentInstance(prediction.entity);
    if (now === UNRESOLVED) return true;
    return prediction.before === null
      ? now === null
      : now !== null && target.sameInstance(now, prediction.before);
  }

  /** Shadow: the `Y.UndoManager` stack item `entry` mirrors. */
  linkOf(entry: HistoryEntry): object | null {
    return (entry as MutableEntry).link;
  }

  /** Shadow: count a write grouped differently from the manager. */
  noteGroupingMismatch(): void {
    this.diagnostics.groupingMismatches += 1;
  }

  // --- stacks ------------------------------------------------------------

  clearRedo(): void {
    this.redoStack = [];
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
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

  private trim(): void {
    if (this.scope !== null) return;
    if (this.undoStack.length > this.limit)
      this.undoStack.splice(0, this.undoStack.length - this.limit);
  }

  private createEntry(origin: unknown): MutableEntry {
    const scope = this.scope;
    const ownLabel = labelOf(origin);
    return {
      id: (nextEntryId += 1),
      label: ownLabel ?? scope?.label,
      origin: ownLabel !== undefined ? origin : scope?.origin,
      meta: new Map(),
      steps: [],
      effects: [],
      index: new Map(),
      link: null,
      localOnly: false,
    };
  }

  /** Append steps, folding a repeated property / entity / body into its
   * first occurrence (first `before`, last `after`). */
  private appendSteps(entry: MutableEntry, steps: readonly HistoryStep[]): void {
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
