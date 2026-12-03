import { LocalMutationDeniedError } from '@repo/engine/scene';
/**
 * The document's undo history, as the editor sees it: labelled entries, the
 * 100-entry cap, the 500 ms coalescing window, `stopCapturing()` boundaries,
 * atomic redo scopes and rollback, local history effects, receipts and late
 * amendments, and `stack-item-added` / `stack-item-popped` events.
 *
 * The work is the store-agnostic {@link HistoryManager}'s: every tracked
 * transaction reaches it through the store's recorder (`WorkspaceDoc` wires
 * `attachYjsHistoryRecorder` to {@link classifyHistoryTransaction} and
 * {@link recordHistoryBatch}), and it inverts recorded steps through a
 * `HistoryTarget`. `Y.UndoManager` is not involved.
 *
 * Tracking. A transaction is tracked (undoable) when its origin — or the
 * origin's constructor — is registered with {@link addTrackedOrigin}. The
 * document registers itself; atomic actions register their `LocalOrigin`
 * while open; the product registers the ProseMirror binding key and agent
 * origins.
 */

import { NODES } from '@repo/engine/scene';
import {
  type HistoryBatch,
  type HistoryEntityPath,
  type HistoryTarget,
} from '@repo/engine/history';
import {
  CAPTURE_TIMEOUT,
  HISTORY_LIMIT,
  HistoryManager,
  type HeldHistoryAction,
  type HeldHistoryPlacement,
  type HistoryEntry,
  type HistoryEvent,
  type HistoryScope,
} from '../history/HistoryManager';
import { PAGES } from '../design-document/workspaceRoots';

export const UNDO_STACK_LIMIT = HISTORY_LIMIT;

/**
 * The node an entity belongs to: `['pages', page, 'nodes', id, …]` in a
 * Yjs document, `['node', id, …]` in the compact store.
 */
function nodeOfEntity(entity: HistoryEntityPath): string | undefined {
  if (entity[0] === PAGES && entity[2] === NODES) return entity[3];
  if (entity[0] === 'node') return entity[1];
  return undefined;
}

/** Is `entity` a node itself, not one of its rows or its text body? */
const isNodeEntity = (entity: HistoryEntityPath): boolean =>
  entity.length === (entity[0] === PAGES ? 4 : 2);
/**
 * The COALESCE window: tracked writes landing within this of each other fold
 * into ONE undo entry — UNLESS `stopCapturing()` closes the group first. Since
 * `atomic` always stopCaptures (isolate) and every live-edit session commits a
 * single `atomic` on release, the only writer that RELIES on this window is
 * per-keystroke text typing (the `ySyncPlugin` tracked origin — see the
 * product's `currentDoc.ts`): it merges a keystroke burst into one undo
 * (cf. ProseMirror `newGroupDelay`).
 */
export const UNDO_CAPTURE_TIMEOUT = CAPTURE_TIMEOUT;

export interface UndoStackItem {
  meta: Map<string, unknown>;
}

export type UndoEventType = 'stack-item-added' | 'stack-item-popped';

export interface UndoEvent {
  stackItem: UndoStackItem;
  origin: unknown;
  type: 'undo' | 'redo';
}

/** Opaque identity for one exact undo/redo stack item owned by this document. */
export interface HistoryReceipt {
  amend(amendment: HistoryAmendment): void;
}

/** A late, untracked effect whose inverse travels with one history item. */
export interface HistoryAmendment {
  readonly apply: () => void;
  readonly revert: () => void;
}

export type UndoEventHandler = (event: UndoEvent) => void;

/** What a per-surface plugin needs to stamp and read entry meta. */
export interface UndoEventSource {
  on(event: UndoEventType, handler: UndoEventHandler): () => void;
}

/** @internal History detached for one atomic action until its outcome. */
export interface AtomicHistoryScope {
  settled: boolean;
  /** The same scope in the history manager. */
  readonly history: HistoryScope;
}

/** The store-side half of history: how to invert recorded steps. */
export interface UndoHistoryBinding {
  readonly manager: HistoryManager;
  readonly target: HistoryTarget;
}

/**
 * A reversible change to state that lives OUTSIDE the document (per-view UI
 * state such as the text-editing target) but must still ride history: undo
 * reverts it, redo re-applies it, together with whatever document writes the
 * same entry carries. Recorded through `Undo.recordLocalEffect`.
 */
export interface LocalHistoryEffect {
  readonly apply: () => void;
  readonly revert: () => void;
}

export type UndoHistoryAction = 'undo' | 'redo' | 'rollback';

/**
 * How history treats one store transaction: `tracked` (an undoable write),
 * `history` (written by undo / redo / rollback), `foreign` (another writer,
 * observed while an atomic action is open), or `null` (not history's).
 */
export type HistoryTransactionKind =
  | 'tracked'
  | 'history'
  | 'foreign'
  /** A write of an action held until it lands (see `holdAction`). */
  | 'held'
  /** A write completing an edit in history (see `addFollowUpOrigin`). */
  | 'follow-up'
  | null;

/** What history reads off one store transaction. */
export interface HistoryTransactionProvenance {
  readonly origin: unknown;
  readonly local: boolean;
}

export interface AtomicHistoryLifecycleEvent {
  readonly scope: AtomicHistoryScope;
  readonly outcome: 'committed' | 'rolled-back';
}

type AtomicHistoryLifecycleHandler = (
  event: AtomicHistoryLifecycleEvent,
) => void;

type HistoryActionScheduler = (action: () => void) => Promise<void>;

export class Undo {
  /** The history that performs undo / redo / rollback. */
  readonly history: HistoryManager;
  /** Where history inverts its steps. */
  readonly target: HistoryTarget;
  private readonly trackedOrigins = new Set<unknown>();
  private readonly followUpOrigins = new Set<unknown>();
  private readonly receipts = new WeakMap<object, HistoryReceipt>();
  private readonly held = new Map<unknown, HeldHistoryAction>();
  /** The history's own action behind each held action handed out. */
  private readonly heldActions = new WeakMap<
    HeldHistoryAction,
    HeldHistoryAction
  >();
  /** Node id → how many holders keep it out of history. */
  private readonly excluded = new Map<string, number>();
  private currentHistoryAction: UndoHistoryAction | null = null;
  private currentAtomicScope: AtomicHistoryScope | null = null;
  private readonly atomicLifecycleHandlers =
    new Set<AtomicHistoryLifecycleHandler>();
  private scheduleHistoryAction: HistoryActionScheduler = (action) => {
    action();
    return Promise.resolve();
  };
  private captureFailureReported = false;
  private readonly subscriptions = new Map<
    UndoEventType,
    Map<UndoEventHandler, Set<() => void>>
  >();

  /** The document's own origin: its graphs write an action's work under it. */
  private readonly hostOrigin: object;

  constructor(trackedOrigin: object, binding: UndoHistoryBinding) {
    this.hostOrigin = trackedOrigin;
    this.trackedOrigins.add(trackedOrigin);
    this.history = binding.manager;
    this.target = binding.target;
    // First listener: every subscriber sees an entry's label and labelled
    // origin in its meta, as on the stack items of earlier versions.
    this.history.on('added', ({ entry }) => {
      if (entry.label !== undefined) entry.meta.set('label', entry.label);
      if (entry.origin !== undefined) entry.meta.set('origin', entry.origin);
    });
  }

  /**
   * Mint a receipt for the entry produced by one exact atomic origin. Origin
   * identity, rather than stack position, makes delayed attachment safe even
   * when another local action has since landed above it. The receipt follows
   * the action across undo / redo (its entries keep the origin).
   */
  createHistoryReceipt(
    origin: object,
    runUntracked: (effect: () => void) => void,
  ): HistoryReceipt {
    const matches = this.history
      .undoEntries()
      .filter((entry) => entry.origin === origin);
    if (matches.length !== 1) {
      throw new Error(
        `Expected exactly one undo item for the supplied action origin, found ${matches.length}`,
      );
    }
    const existing = this.receipts.get(origin);
    if (existing) return existing;
    const receipt: HistoryReceipt = Object.freeze({
      amend: (amendment: HistoryAmendment) => {
        const effect = {
          apply: () => runUntracked(amendment.apply),
          revert: () => runUntracked(amendment.revert),
        };
        if (!this.history.amend(origin, effect))
          throw new Error(
            'History receipt does not refer to an applied undo item',
          );
        effect.apply();
      },
    });
    this.receipts.set(origin, receipt);
    return receipt;
  }

  /**
   * Hold the transactions written under `writeOrigin` for one action that
   * enters history only on `commit` as one entry (see `HistoryManager.holdAction`).
   */
  holdAction(
    writeOrigin: object,
    {
      includeExcluded = true,
      placement,
    }: { includeExcluded?: boolean; placement?: HeldHistoryPlacement } = {},
  ): HeldHistoryAction {
    if (this.held.has(writeOrigin))
      throw new Error('This origin already holds an action');
    const action = this.history.holdAction(writeOrigin, placement);
    const release = () => this.held.delete(writeOrigin);
    const owned: HeldHistoryAction = {
      record: (batch) =>
        action.record(
          includeExcluded || this.excluded.size === 0
            ? batch
            : this.withoutExcluded(batch),
        ),
      commit: (options) => {
        release();
        const continues =
          options?.continues && this.heldActions.get(options.continues);
        return action.commit(
          options && { ...options, continues: continues || undefined },
        );
      },
      discard: () => {
        release();
        action.discard();
      },
    };
    this.held.set(writeOrigin, owned);
    this.heldActions.set(owned, action);
    return owned;
  }

  /**
   * Keep these nodes (with their rows and text bodies, on whichever page
   * they are) out of history until the returned release: no write to them,
   * whoever makes it, enters an entry, so undo and redo can neither take
   * them back nor bring them back.
   */
  keepNodesOutOfHistory(nodeIds: readonly string[]): () => void {
    for (const id of nodeIds)
      this.excluded.set(id, (this.excluded.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const id of nodeIds) {
        const count = this.excluded.get(id)! - 1;
        if (count === 0) this.excluded.delete(id);
        else this.excluded.set(id, count);
      }
    };
  }

  private isExcluded(entity: HistoryEntityPath): boolean {
    const id = nodeOfEntity(entity);
    return id !== undefined && this.excluded.has(id);
  }

  /**
   * A kept-out node never appears or disappears through history. Its other
   * changes stay out too, unless the same transaction changed other nodes:
   * then they are part of that action, which must undo whole (a wrap that
   * took the node in, undone without moving it back out).
   */
  private withoutExcluded(batch: HistoryBatch): HistoryBatch {
    const mixed = batch.steps.some((step) => !this.isExcluded(step.entity));
    const steps = batch.steps.filter(
      (step) =>
        !this.isExcluded(step.entity) ||
        (mixed && !(step.kind === 'lifecycle' && isNodeEntity(step.entity))),
    );
    return steps.length === batch.steps.length ? batch : { ...batch, steps };
  }

  /** Register an origin whose transactions are tracked (undoable) writes. */
  addTrackedOrigin(origin: unknown): void {
    this.trackedOrigins.add(origin);
  }

  /** Register an origin whose writes join the entry they follow up. */
  addFollowUpOrigin(origin: unknown): void {
    this.followUpOrigins.add(origin);
  }

  /** Unregister a previously-added origin. */
  removeTrackedOrigin(origin: unknown): void {
    this.trackedOrigins.delete(origin);
  }

  /** Explicit coalesce boundary (§7.3). Called at gesture-end hooks. */
  stopCapturing(): void {
    this.history.stopCapturing();
  }

  /** Is `origin` the origin of writes this history makes itself? */
  isHistoryOrigin(origin: unknown): boolean {
    return origin === this.history.origin;
  }

  /**
   * How history treats `transaction` (see {@link HistoryTransactionKind}).
   * Store-agnostic: a Yjs transaction and a compact change's provenance both
   * carry exactly the origin and locality it reads.
   */
  classifyHistoryTransaction(
    transaction: HistoryTransactionProvenance,
  ): HistoryTransactionKind {
    const origin = transaction.origin;
    if (origin === this.history.origin) return 'history';
    if (this.held.has(origin)) return 'held';
    if (this.followUpOrigins.has(origin)) return 'follow-up';
    if (
      this.trackedOrigins.has(origin) ||
      (!!origin &&
        this.trackedOrigins.has(
          (origin as { constructor: unknown }).constructor,
        ))
    )
      return 'tracked';
    if (!transaction.local && this.history.activeScope !== null)
      return 'foreign';
    return null;
  }

  /** Record one classified transaction's steps. */
  recordHistoryBatch(batch: HistoryBatch, kind: HistoryTransactionKind): void {
    // A held action owns what it writes, kept out of everyone else's history.
    if (this.excluded.size > 0 && kind !== 'held')
      batch = this.withoutExcluded(batch);
    if (kind === 'history') {
      this.history.recordHistory(batch);
      return;
    }
    if (kind === 'foreign') {
      this.history.recordForeign(batch);
      return;
    }
    if (kind === 'follow-up') {
      // Kept-out nodes stay out entirely: no edit can claim their changes.
      const steps = batch.steps.filter((step) => !this.isExcluded(step.entity));
      this.history.recordFollowUp({ ...batch, steps });
      return;
    }
    if (kind === 'held') {
      const action = this.held.get(batch.origin);
      if (action) action.record(batch);
      else batch.retention?.release();
      return;
    }
    if (kind !== 'tracked') return;
    // A transaction that changed nothing history scopes leaves no entry.
    if (batch.steps.length === 0) {
      batch.retention?.release();
      return;
    }
    this.history.recordTracked(batch);
  }

  /**
   * The store could not report a transaction. History no longer describes
   * the document, so undoing through it could write the wrong thing: drop it
   * (the change itself stands) and report once.
   */
  noteHistoryCaptureFailure(error: unknown): void {
    if (!this.captureFailureReported) {
      this.captureFailureReported = true;
      console.error(
        '[workspace] history failed to record a change; history cleared',
        error,
      );
    }
    this.history.clear();
  }

  /** @internal Bind user history commands to the document action queue. */
  setHistoryActionScheduler(scheduler: HistoryActionScheduler): void {
    this.scheduleHistoryAction = scheduler;
  }

  undo(): void {
    void this.undoAsync().catch((error) => {
      if (!(error instanceof LocalMutationDeniedError)) throw error;
    });
  }

  redo(): void {
    void this.redoAsync().catch((error) => {
      if (!(error instanceof LocalMutationDeniedError)) throw error;
    });
  }

  /** Awaitable form for callers that need to observe queue contention. */
  undoAsync(): Promise<void> {
    return this.scheduleHistoryAction(() => this.runHistoryAction('undo'));
  }

  /** Awaitable form for callers that need to observe queue contention. */
  redoAsync(): Promise<void> {
    return this.scheduleHistoryAction(() => this.runHistoryAction('redo'));
  }

  /**
   * Exact synchronous history discriminator: set while undo, redo or a
   * rollback is writing, so observers can classify the transaction without
   * inspecting labels or retaining timing state.
   */
  get activeHistoryAction(): UndoHistoryAction | null {
    return this.currentHistoryAction;
  }

  /**
   * Record a change to state outside the document so history restores it.
   * The effect has ALREADY been applied by the caller; history only replays
   * `revert` on undo and `apply` on redo. No document write happens.
   *
   * It lands where a tracked write made at this moment would: inside an
   * atomic action, on that action's entry (minting the entry when the action
   * has not written yet, so a later write in the action joins it); outside
   * one, on the entry still inside the capture window, or a fresh entry.
   * `origin` is reported on `stack-item-added` like a transaction origin.
   */
  recordLocalEffect(effect: LocalHistoryEffect, origin: unknown): void {
    this.history.recordLocalEffect(effect, origin);
  }

  private runHistoryAction(action: 'undo' | 'redo'): void {
    this.currentHistoryAction = action;
    try {
      if (action === 'redo') this.history.redo(this.target);
      else this.history.undo(this.target);
    } finally {
      this.currentHistoryAction = null;
    }
  }

  /**
   * Detach pre-existing redo entries before an atomic action; the outcome
   * decides whether they come back (rollback) or go (commit).
   */
  beginAtomicScope(label?: string, origin?: unknown): AtomicHistoryScope {
    const scope: AtomicHistoryScope = {
      settled: false,
      history: this.history.beginScope(label, origin, [this.hostOrigin]),
    };
    this.currentAtomicScope = scope;
    return scope;
  }

  /** Exact top-level atomic scope while its commit/rollback outcome is pending. */
  get activeAtomicHistoryScope(): AtomicHistoryScope | null {
    return this.currentAtomicScope;
  }

  /** Is `item` an entry the open atomic action wrote (not another writer's)? */
  isAtomicActionEntry(item: UndoStackItem): boolean {
    return this.history.isActionEntry(item as HistoryEntry);
  }

  /** Observe the real `AtomicContext` outcome without labels or timing guesses. */
  subscribeAtomicHistoryLifecycle(
    handler: AtomicHistoryLifecycleHandler,
  ): () => void {
    this.atomicLifecycleHandlers.add(handler);
    return () => this.atomicLifecycleHandlers.delete(handler);
  }

  /** @internal A successful new action invalidates the detached redo branch. */
  commitAtomicScope(scope: AtomicHistoryScope): void {
    this.assertOpenScope(scope);
    scope.settled = true;
    this.history.commitScope(scope.history);
    this.finishAtomicScope(scope, 'committed');
  }

  /**
   * @internal A failed action: history inverts everything the action wrote
   * and restores the prior redo branch (see `HistoryManager.rollbackScope`).
   * Without `invert` only the history bookkeeping is unwound (an action that
   * failed to open never wrote).
   */
  rollbackAtomicScope(scope: AtomicHistoryScope, invert = true): void {
    this.assertOpenScope(scope);
    scope.settled = true;
    this.currentHistoryAction = 'rollback';
    try {
      this.history.rollbackScope(scope.history, invert ? this.target : null);
    } finally {
      this.currentHistoryAction = null;
      this.finishAtomicScope(scope, 'rolled-back');
    }
  }

  private finishAtomicScope(
    scope: AtomicHistoryScope,
    outcome: AtomicHistoryLifecycleEvent['outcome'],
  ): void {
    if (this.currentAtomicScope === scope) this.currentAtomicScope = null;
    const event = Object.freeze({ scope, outcome });
    for (const handler of this.atomicLifecycleHandlers) {
      try {
        handler(event);
      } catch {
        // Atomic lifecycle observers are observational and cannot change the
        // workspace commit/rollback outcome.
      }
    }
  }

  private assertOpenScope(scope: AtomicHistoryScope): void {
    if (scope.settled)
      throw new Error('Atomic history scope is already settled');
  }

  /** The entry a held action landed in, while it is in history. */
  heldEntry(held: HeldHistoryAction): HistoryEntry | undefined {
    const action = this.heldActions.get(held);
    return action ? this.history.heldEntry(action) : undefined;
  }

  /**
   * Take the entry a held action landed in out of history: the action was
   * taken back outside it (see `HistoryManager.forget`). False when it has
   * no entry on either stack.
   */
  forgetHeld(held: HeldHistoryAction): boolean {
    const action = this.heldActions.get(held);
    return action ? this.history.forgetHeld(action) : false;
  }

  /** Drop all redo entries without touching undo history. */
  clearRedo(): void {
    this.history.clearRedo();
  }

  /** Drop all undo and redo entries. */
  clear(): void {
    this.history.clear();
  }

  canUndo(): boolean {
    return this.history.undoDepth > 0;
  }

  canRedo(): boolean {
    return this.history.redoDepth > 0;
  }

  /** Current undo stack depth. */
  get undoStackLength(): number {
    return this.history.undoDepth;
  }

  /** Undo entries, oldest first (inspection). */
  undoEntries(): readonly UndoStackItem[] {
    return this.history.undoEntries();
  }

  /** Redo entries, oldest first (inspection). */
  redoEntries(): readonly UndoStackItem[] {
    return this.history.redoEntries();
  }

  /** Label of the item currently at the top of the undo stack, or
   *  `undefined` if none was attached. Useful for surfacing "Undo X" in UI. */
  peekUndoLabel(): string | undefined {
    return this.history.peekUndo()?.label;
  }

  /** Origin the top undo entry was written under, when it was a labelled one. */
  peekUndoOrigin(): unknown {
    return this.history.peekUndo()?.origin;
  }

  /** How many undo entries were written under an origin `matches` accepts. */
  countUndoEntries(matches: (origin: unknown) => boolean): number {
    return this.history.undoEntries().filter((entry) => matches(entry.origin))
      .length;
  }

  /**
   * Undo entries while the top one's origin `matches`; resolves with how many.
   * The check and the undos run as ONE history action, so behind an in-flight
   * atomic the top is read only once that atomic has landed.
   */
  async undoWhile(matches: (origin: unknown) => boolean): Promise<number> {
    let undone = 0;
    await this.scheduleHistoryAction(() => {
      while (this.canUndo() && matches(this.peekUndoOrigin())) {
        this.runHistoryAction('undo');
        undone += 1;
      }
    });
    return undone;
  }

  /** Label of the item currently at the top of the redo stack. */
  peekRedoLabel(): string | undefined {
    return this.history.peekRedo()?.label;
  }

  /** The entry at the top of the undo stack, to address that exact entry later. */
  peekUndoEntry(): UndoStackItem | undefined {
    return this.history.peekUndo();
  }

  /**
   * Give an entry the label that became known only after it was written.
   * False when the entry has left the undo stack (undone or trimmed).
   */
  relabel(entry: UndoStackItem, label: string): boolean {
    if (!this.history.relabel(entry as HistoryEntry, label)) return false;
    entry.meta.set('label', label);
    return true;
  }

  /**
   * Subscribe to entry lifecycle events. Consumers use this to attach sidecar
   * metadata (selection snapshots, the text caret) onto entries so it can be
   * restored on undo/redo. `stack-item-added` fires for a new entry and for
   * the counterpart an undo / redo pushes onto the other stack; `popped` for
   * the entry an undo, redo or rollback consumed. Returns an unsubscribe.
   */
  on(event: UndoEventType, handler: UndoEventHandler): () => void {
    const off = this.history.on(
      event === 'stack-item-added' ? 'added' : 'popped',
      (e: HistoryEvent) =>
        handler({ stackItem: e.entry, origin: e.origin, type: e.type }),
    );
    let byHandler = this.subscriptions.get(event);
    if (!byHandler) this.subscriptions.set(event, (byHandler = new Map()));
    const offs = byHandler.get(handler) ?? new Set<() => void>();
    byHandler.set(handler, offs);
    const unsubscribe = () => {
      off();
      offs.delete(unsubscribe);
    };
    offs.add(unsubscribe);
    return unsubscribe;
  }

  off(event: UndoEventType, handler: UndoEventHandler): void {
    for (const off of [...(this.subscriptions.get(event)?.get(handler) ?? [])])
      off();
  }

  destroy(): void {
    this.atomicLifecycleHandlers.clear();
    this.currentAtomicScope = null;
    this.history.destroy();
  }
}
