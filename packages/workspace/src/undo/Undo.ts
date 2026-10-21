import { LocalMutationDeniedError } from '@repo/engine/scene';
/**
 * Thin wrapper over `Y.UndoManager`. Responsibilities:
 *
 * 1. Scope assembly — takes the top-level Y.Maps that should participate in
 *    undo (nodes per page, sets, modes, collections, activeModes,
 *    setStatuses, meta).
 * 2. Origin tracking — only tracks transactions whose origin is registered
 *    via `trackedOrigins` (§4.6). `WorkspaceDoc` passes itself in at
 *    construction; labeled transactions temporarily register a transient
 *    `LocalOrigin` object (see `WorkspaceDoc.atomic`).
 * 3. Metadata labels — the `stack-item-added` handler reads `origin.label`
 *    off `LocalOrigin`-shaped origins and writes it to `stackItem.meta` so
 *    the UI can surface per-step labels.
 * 4. Stack trim — `undoStack` is capped at `UNDO_STACK_LIMIT = 100`.
 *    (Yjs clears `redoStack` automatically on the next tracked write.)
 * 5. Explicit boundary — `stopCapturing()` exposed for gesture-end / blur
 *    wiring (§7.3 coalesce boundary mapping).
 */

import * as Y from 'yjs';
import type { LocalOrigin } from '@repo/engine/scene';
import type { HistoryBatch, HistoryTarget } from '@repo/engine/history';
import {
  HistoryManager,
  type HistoryEntry,
  type HistoryEvent,
  type HistoryScope,
} from '../history/HistoryManager';

export const UNDO_STACK_LIMIT = 100;
/**
 * Yjs UndoManager merge window. Consecutive tracked Yjs transactions within this
 * window collapse into a single undo stack item — the original Yjs purpose: group a
 * burst of rapid keystrokes into one "burst" undo entry. The in-canvas text editor's
 * `ySyncPlugin` writes one tracked transaction PER keystroke (not wrapped in a
 * `doc.atomic`), so this window is what makes Cmd+Z revert a typing burst rather than
 * a single character.
 *
 * Direct-manipulation gestures (drag/resize/rotate) do NOT rely on this window and
 * are NOT merged by it: each commits through `doc.atomic`, and `AtomicContext`
 * brackets every action with `stopCapturing()` (at open + commit) to force an
 * undo-stack boundary — so two fast consecutive gestures land as TWO separate undo
 * entries. Asserted by `atomicAction.edge.test.ts` (Category G: "two consecutive
 * atomic Moves produce two separate undo entries").
 */
/**
 * The COALESCE window: tracked writes landing within this of each other fold
 * into ONE undo entry — UNLESS `stopCapturing()` closes the group first. Since
 * `atomic` always stopCaptures (isolate) and every live-edit session — property /
 * color scrubs, path editing, shape creation, and the canvas transform gestures
 * — now previews on an ephemeral overlay and commits a single `atomic` on
 * release (the batch-on-release `LiveEditSession` primitive; no reliance on time),
 * the ONLY writer that RELIES on this window is per-keystroke text typing (the
 * `ySyncPlugin` tracked origin — see `currentDoc.ts`): it merges a keystroke
 * burst into one undo. So this is effectively the text lane's group delay
 * (cf. ProseMirror `newGroupDelay`), NOT a hidden global others lean on. Yjs
 * offers no per-write timeout; 0 would make every change its own step (text →
 * char-by-char undo), so it stays 500.
 */
const CAPTURE_TIMEOUT = 500;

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

interface ManagerInternals {
  currStackItem: UndoStackItem | null;
  lastChange: number;
  captureTimeout: number;
}

type NativeUndoStackItem = Y.UndoManager['redoStack'][number];

interface HistoryReceiptState {
  currentItem: NativeUndoStackItem;
  readonly amendments: HistoryAmendment[];
}

/** @internal Redo history detached for one atomic action. */
export interface AtomicRedoScope {
  readonly stackItems: NativeUndoStackItem[];
  /** Undo depth when the action opened; items above it belong to the action. */
  readonly baselineUndoLength: number;
  settled: boolean;
  /** The same scope in the history manager. */
  readonly history: HistoryScope;
}

/**
 * Which history performs undo / redo. `yjs` is production: `Y.UndoManager`
 * acts and the {@link HistoryManager} records next to it (shadow mode).
 * `history` lets the manager act instead; it is reachable only through a test
 * seam until the switch is reviewed.
 */
export type HistoryDriver = 'yjs' | 'history';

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

export interface AtomicHistoryLifecycleEvent {
  readonly scope: AtomicRedoScope;
  readonly outcome: 'committed' | 'rolled-back';
}

type AtomicHistoryLifecycleHandler = (
  event: AtomicHistoryLifecycleEvent,
) => void;

type HistoryActionScheduler = (action: () => void) => Promise<void>;

export class Undo {
  /**
   * Direct handle to the wrapped Y.UndoManager. Exposed so per-surface
   * plugins (e.g. the product's `yUndoBridge` ProseMirror plugin) can attach
   * their own `stack-item-added` / `stack-item-popped` listeners to stamp
   * surface-specific meta (PM relative cursor positions) onto the shared
   * stack items — without having to route through the more opinionated
   * `on(event, handler)` wrapper that's optimised for app-level
   * subscribers.
   *
   * Callers must NOT call `.destroy()` on this instance — the lifecycle is
   * owned by `WorkspaceDoc`. The PM `yUndoPlugin`'s built-in destroy logic
   * is the reason the product runs a forked-down `yUndoBridge` instead of
   * the upstream plugin.
   */
  readonly manager: Y.UndoManager;
  private readonly receiptStates = new WeakMap<
    HistoryReceipt,
    HistoryReceiptState
  >();
  private readonly sidecars = new WeakMap<
    NativeUndoStackItem,
    HistoryReceiptState
  >();
  private readonly receiptsByItem = new WeakMap<
    NativeUndoStackItem,
    HistoryReceipt
  >();
  /**
   * Entries minted by `recordLocalEffect` that carry no document change. A
   * Y.UndoManager pop silently discards an item that changes nothing, so
   * these are popped here instead — until a later write in the same capture
   * window merges document changes into one, which makes it ordinary.
   */
  private readonly localItems = new WeakSet<NativeUndoStackItem>();
  private pendingHistoryError: unknown;
  private hasPendingHistoryError = false;
  private currentHistoryAction: UndoHistoryAction | null = null;
  private currentAtomicScope: AtomicRedoScope | null = null;
  private readonly atomicLifecycleHandlers =
    new Set<AtomicHistoryLifecycleHandler>();
  private scheduleHistoryAction: HistoryActionScheduler = (action) => {
    action();
    return Promise.resolve();
  };
  /**
   * The store-agnostic history, recording every action next to
   * `Y.UndoManager` (see {@link HistoryDriver}).
   */
  readonly history: HistoryManager;
  private readonly historyTarget: HistoryTarget | null;
  private driver: HistoryDriver = 'yjs';
  /** What `Y.UndoManager` did with the transaction being recorded. */
  private pendingYjsCapture: {
    readonly kind: 'added' | 'updated';
    readonly item: NativeUndoStackItem;
  } | null = null;
  /** Stack items `Y.UndoManager` popped / pushed during one history action. */
  private mirror: {
    popped: NativeUndoStackItem | null;
    added: NativeUndoStackItem | null;
  } | null = null;

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- required by Y.UndoManager's scope API.
    scope: Y.AbstractType<any> | Y.AbstractType<any>[],
    trackedOrigin: object,
    history?: UndoHistoryBinding,
  ) {
    this.manager = new Y.UndoManager(scope, {
      trackedOrigins: new Set([trackedOrigin]),
      captureTimeout: CAPTURE_TIMEOUT,
    });
    this.history =
      history?.manager ??
      new HistoryManager({ mergeText: (first) => first });
    this.historyTarget = history?.target ?? null;
    this.manager.on(
      'stack-item-updated',
      (event: { stackItem: NativeUndoStackItem }) => {
        this.pendingYjsCapture = { kind: 'updated', item: event.stackItem };
      },
    );

    this.manager.on(
      'stack-item-added',
      (event: { stackItem: UndoStackItem; origin: unknown }) => {
        // During undo/redo, Yjs creates a fresh stack item on the opposite
        // stack with origin=UndoManager itself. Carry the label from the
        // currently-being-popped item (`manager.currStackItem`) so redoing
        // later still surfaces the original label in the UI.
        const popped = (this.manager as unknown as ManagerInternals)
          .currStackItem as NativeUndoStackItem | null;
        const inferred = popped?.meta.get('label');
        const fromPopped = typeof inferred === 'string' ? inferred : undefined;
        const label = extractLabel(event.origin) ?? fromPopped;
        if (label) event.stackItem.meta.set('label', label);

        // Preserve exact receipt ownership as Yjs replaces the popped item
        // with its undo/redo counterpart on the opposite stack.
        const historyOrigin = popped?.meta.get('origin');
        if (historyOrigin !== undefined) {
          event.stackItem.meta.set('origin', historyOrigin);
        } else if (extractLabel(event.origin) !== undefined) {
          // Yjs keeps no origin on a stack item. A labelled origin is one a
          // caller can address its entries by (`peekUndoOrigin`).
          event.stackItem.meta.set('origin', event.origin);
        }
        const sidecar = popped ? this.sidecars.get(popped) : undefined;
        if (popped && sidecar) {
          const nextItem = event.stackItem as NativeUndoStackItem;
          sidecar.currentItem = nextItem;
          this.sidecars.set(nextItem, sidecar);
          const receipt = this.receiptsByItem.get(popped);
          if (receipt) this.receiptsByItem.set(nextItem, receipt);
        }

        if (this.mirror) this.mirror.added = event.stackItem as NativeUndoStackItem;
        else
          this.pendingYjsCapture = {
            kind: 'added',
            item: event.stackItem as NativeUndoStackItem,
          };

        // Open atomic actions still need every new entry and the full prior
        // stack for rollback. Enforce the cap only once their outcome settles.
        this.trimUndoStack();
      },
    );
    this.manager.on('stack-item-popped', (event: UndoEvent) => {
      if (this.mirror)
        this.mirror.popped = event.stackItem as NativeUndoStackItem;
      const sidecar = this.sidecars.get(event.stackItem as NativeUndoStackItem);
      if (!sidecar) return;
      const amendments =
        event.type === 'undo'
          ? [...sidecar.amendments].reverse()
          : sidecar.amendments;
      for (const amendment of amendments) {
        try {
          if (event.type === 'undo') amendment.revert();
          else amendment.apply();
        } catch (error) {
          if (!this.hasPendingHistoryError) {
            this.pendingHistoryError = error;
            this.hasPendingHistoryError = true;
          }
        }
      }
    });
  }

  /**
   * Mint a receipt for the stack item produced by one exact atomic origin.
   * Origin identity, rather than stack position, makes delayed attachment safe
   * even when another local action has since landed above it.
   */
  createHistoryReceipt(
    origin: object,
    runUntracked: (effect: () => void) => void,
  ): HistoryReceipt {
    if (this.driver === 'history')
      return this.createManagedReceipt(origin, runUntracked);
    const matches = this.manager.undoStack.filter(
      (candidate) => candidate.meta.get('origin') === origin,
    );
    if (matches.length !== 1) {
      throw new Error(
        `Expected exactly one undo item for the supplied action origin, found ${matches.length}`,
      );
    }
    const item = matches[0]!;
    const existing = this.receiptsByItem.get(item);
    if (existing) return existing;
    const receipt: HistoryReceipt = Object.freeze({
      amend: (amendment: HistoryAmendment) => {
        const effect = {
          apply: () => runUntracked(amendment.apply),
          revert: () => runUntracked(amendment.revert),
        };
        this.amendHistory(receipt, effect);
        // Shadow: the same (already applied) effect rides the manager's entry.
        this.history.amend(origin, effect);
      },
    });
    // A local history effect may already ride this item; share its sidecar.
    const state: HistoryReceiptState = this.sidecars.get(item) ?? {
      currentItem: item,
      amendments: [],
    };
    this.receiptStates.set(receipt, state);
    this.sidecars.set(item, state);
    this.receiptsByItem.set(item, receipt);
    return receipt;
  }

  /** Drive mode: receipts address the history manager's entries. */
  private createManagedReceipt(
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
    return Object.freeze({
      amend: (amendment: HistoryAmendment) => {
        const effect = {
          apply: () => runUntracked(amendment.apply),
          revert: () => runUntracked(amendment.revert),
        };
        if (!this.history.amend(origin, effect))
          throw new Error('History receipt does not refer to an applied undo item');
        effect.apply();
      },
    });
  }

  /** Apply and attach a reversible late effect to an exact history receipt. */
  private amendHistory(
    receipt: HistoryReceipt,
    amendment: HistoryAmendment,
  ): void {
    const state = this.receiptStates.get(receipt);
    if (!state)
      throw new Error('History receipt is not owned by this document');
    if (!this.manager.undoStack.includes(state.currentItem)) {
      throw new Error('History receipt does not refer to an applied undo item');
    }
    state.amendments.push(amendment);
    amendment.apply();
  }

  /** Register a transient origin with the UndoManager so a transaction using
   *  that origin is tracked as an undoable local edit. Used by
   *  `WorkspaceDoc.atomic` to pass a `LocalOrigin` through
   *  Y.Doc.transact while still being tracked. */
  addTrackedOrigin(origin: unknown): void {
    this.manager.trackedOrigins.add(origin);
  }

  /** Unregister a previously-added origin. */
  removeTrackedOrigin(origin: unknown): void {
    this.manager.trackedOrigins.delete(origin);
  }

  /** Explicit coalesce boundary (§7.3). Called at gesture-end hooks. */
  stopCapturing(): void {
    this.manager.stopCapturing();
    this.history.stopCapturing();
  }

  /**
   * Is `transaction` one history has to see: a tracked (undoable) write, or
   * the writes of an undo / redo in progress? Same predicate as
   * `Y.UndoManager`'s, so both record exactly the same transactions.
   */
  acceptsHistoryTransaction(transaction: Y.Transaction): boolean {
    const origin = transaction.origin;
    if (origin === this.manager || origin === this.history.origin) return true;
    const tracked = this.manager.trackedOrigins;
    return (
      tracked.has(origin) ||
      (!!origin && tracked.has((origin as { constructor: unknown }).constructor))
    );
  }

  /** Record one accepted transaction's steps in the history manager. */
  recordHistoryBatch(batch: HistoryBatch): void {
    const yjs = this.pendingYjsCapture;
    this.pendingYjsCapture = null;
    if (batch.origin === this.manager || batch.origin === this.history.origin) {
      this.history.recordHistory(batch);
      return;
    }
    // Y.UndoManager ignores a transaction that changed nothing it scopes.
    if (batch.steps.length === 0 && yjs === null) return;
    const added = this.history.recordTracked(
      batch,
      yjs?.kind === 'added' ? yjs.item : null,
    );
    if (this.driver === 'yjs' && added !== (yjs?.kind === 'added'))
      this.history.noteGroupingMismatch();
  }

  /**
   * The store could not report a transaction. While `Y.UndoManager` performs
   * undo this costs only the shadow's accuracy, so the write goes on; once
   * the history manager performs undo, it is an error.
   */
  noteHistoryCaptureFailure(error: unknown): void {
    this.history.diagnostics.captureFailures += 1;
    this.pendingYjsCapture = null;
    if (this.driver === 'history') throw error;
    if (this.history.diagnostics.captureFailures === 1)
      console.error('[workspace] history shadow failed to record a change', error);
  }

  /** Which history performs undo / redo. */
  get historyDriver(): HistoryDriver {
    return this.driver;
  }

  /**
   * @internal Test seam: let the history manager perform undo / redo, as the
   * phase after shadow mode will. Call before any history exists.
   */
  __driveWithHistoryManagerForTesting(): void {
    if (!this.historyTarget)
      throw new Error('No history target is bound to this document');
    this.driver = 'history';
  }

  /** Add a scope member after construction (e.g. new page added). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- required by Y.UndoManager's scope API.
  addToScope(scope: Y.AbstractType<any>): void {
    this.manager.addToScope(scope);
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

  /** @internal Rollback already owns the action queue and must never re-enqueue. */
  undoImmediately(): void {
    this.runHistoryAction('rollback');
  }

  /**
   * Exact synchronous history discriminator. Yjs emits `afterTransaction`
   * inside `UndoManager.undo()` / `redo()`, so observers can classify the
   * transaction without inspecting labels or retaining timing state.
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
    if (this.driver === 'history') {
      this.history.recordLocalEffect(effect, origin);
      return;
    }
    const before = this.manager.undoStack.length;
    const top = this.manager.undoStack[before - 1];
    this.recordYjsLocalEffect(effect, origin);
    const added =
      this.manager.undoStack[this.manager.undoStack.length - 1] !== top
        ? this.manager.undoStack[this.manager.undoStack.length - 1]!
        : null;
    if (this.history.recordLocalEffect(effect, origin, added) !== (added !== null))
      this.history.noteGroupingMismatch();
    this.pendingYjsCapture = null;
  }

  private recordYjsLocalEffect(effect: LocalHistoryEffect, origin: unknown): void {
    const internals = this.manager as unknown as ManagerInternals;
    const stack = this.manager.undoStack;
    const scope = this.currentAtomicScope;
    const now = Date.now();
    const top = stack[stack.length - 1];
    const joinsTop = scope
      ? stack.length > scope.baselineUndoLength
      : internals.lastChange > 0 &&
        now - internals.lastChange < internals.captureTimeout;
    if (top && joinsTop) {
      this.attachLocalEffect(top, effect);
      return;
    }
    // A new entry outside an action invalidates redo exactly as a tracked
    // write does; inside one, the action's redo scope settles it on commit.
    if (!scope) this.clearRedo();
    const item = this.createLocalItem();
    stack.push(item);
    this.attachLocalEffect(item, effect);
    // Open the capture window so the action's (or the burst's) next tracked
    // write merges into this entry instead of starting a second one.
    internals.lastChange = now;
    this.emitStackEvent('stack-item-added', {
      stackItem: item,
      origin,
      type: 'undo',
    });
  }

  private attachLocalEffect(
    item: NativeUndoStackItem,
    effect: LocalHistoryEffect,
  ): void {
    let state = this.sidecars.get(item);
    if (!state) {
      state = { currentItem: item, amendments: [] };
      this.sidecars.set(item, state);
    }
    state.amendments.push(effect);
  }

  private createLocalItem(): NativeUndoStackItem {
    const item = {
      insertions: Y.createDeleteSet(),
      deletions: Y.createDeleteSet(),
      meta: new Map(),
    } as unknown as NativeUndoStackItem;
    this.localItems.add(item);
    return item;
  }

  private isLocalOnly(item: NativeUndoStackItem): boolean {
    return (
      this.localItems.has(item) &&
      item.insertions.clients.size === 0 &&
      item.deletions.clients.size === 0
    );
  }

  private emitStackEvent(
    name: UndoEventType,
    event: { stackItem: UndoStackItem; origin: unknown; type: 'undo' | 'redo' },
  ): void {
    (
      this.manager as unknown as {
        emit(name: string, args: unknown[]): void;
      }
    ).emit(name, [{ ...event, changedParentTypes: new Map() }, this.manager]);
  }

  /**
   * Pop one history entry. Y.UndoManager handles document entries; an entry
   * carrying only local effects is popped here, mirroring Yjs's event order
   * (counterpart `stack-item-added`, then `stack-item-popped`). Local entries
   * are hidden from Yjs while it pops, because its loop would otherwise
   * discard one as a no-op on its way past a dead document entry.
   */
  private popHistoryItem(kind: 'undo' | 'redo'): void {
    const stack =
      kind === 'undo' ? this.manager.undoStack : this.manager.redoStack;
    let localIndex = -1;
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (this.isLocalOnly(stack[index]!)) {
        localIndex = index;
        break;
      }
    }
    if (localIndex === stack.length - 1 && localIndex >= 0) {
      this.popLocalItem(kind);
      return;
    }
    const hidden = localIndex >= 0 ? stack.splice(0, localIndex + 1) : [];
    let popped: unknown;
    try {
      popped = kind === 'undo' ? this.manager.undo() : this.manager.redo();
    } finally {
      stack.unshift(...hidden);
    }
    // Every document entry above the local one was dead; Yjs would have
    // carried on to the next entry, which is the local one.
    if (popped === null && hidden.length > 0) this.popLocalItem(kind);
  }

  private popLocalItem(kind: 'undo' | 'redo'): void {
    const internals = this.manager as unknown as ManagerInternals;
    const from =
      kind === 'undo' ? this.manager.undoStack : this.manager.redoStack;
    const to = kind === 'undo' ? this.manager.redoStack : this.manager.undoStack;
    const popped = from.pop()!;
    const counterpart = this.createLocalItem();
    if (kind === 'undo') this.manager.stopCapturing();
    internals.currStackItem = popped;
    try {
      to.push(counterpart);
      this.emitStackEvent('stack-item-added', {
        stackItem: counterpart,
        origin: this.manager,
        type: kind === 'undo' ? 'redo' : 'undo',
      });
      this.emitStackEvent('stack-item-popped', {
        stackItem: popped,
        origin: this.manager,
        type: kind,
      });
    } finally {
      internals.currStackItem = null;
    }
  }

  private runHistoryAction(action: UndoHistoryAction): void {
    if (this.driver === 'history') {
      this.runManagedHistoryAction(action);
      return;
    }
    this.currentHistoryAction = action;
    this.pendingHistoryError = undefined;
    this.hasPendingHistoryError = false;
    this.mirror = { popped: null, added: null };
    const prediction = this.predictShadowAction(action);
    this.history.beginMirror();
    try {
      try {
        this.popHistoryItem(action === 'redo' ? 'redo' : 'undo');
      } finally {
        const mirror = this.mirror;
        this.mirror = null;
        if (prediction)
          this.history.checkPrediction(
            prediction.steps,
            mirror.popped === prediction.item,
            this.historyTarget!,
          );
        this.history.endMirror(
          action === 'redo' ? 'redo' : 'undo',
          mirror.popped,
          mirror.added,
          this.manager.undoStack,
          this.manager.redoStack,
        );
      }

      // Sidecar effects run from Yjs' synchronous `stack-item-popped` event.
      // Surface the first failure only after Yjs has cleared `currStackItem`.
      if (this.hasPendingHistoryError) throw this.pendingHistoryError;
    } finally {
      this.currentHistoryAction = null;
      this.pendingHistoryError = undefined;
      this.hasPendingHistoryError = false;
    }
  }

  /** Shadow: what the history manager would do with the entry about to be
   * undone, judged before `Y.UndoManager` acts. */
  private predictShadowAction(action: UndoHistoryAction) {
    if (!this.historyTarget) return null;
    const stack =
      action === 'redo' ? this.manager.redoStack : this.manager.undoStack;
    const item = stack[stack.length - 1];
    const entry =
      action === 'redo' ? this.history.peekRedo() : this.history.peekUndo();
    if (!item || !entry || this.history.linkOf(entry) !== item) return null;
    return {
      item,
      steps: this.history.predict(entry, this.historyTarget),
    };
  }

  private runManagedHistoryAction(action: UndoHistoryAction): void {
    this.currentHistoryAction = action;
    try {
      if (action === 'redo') this.history.redo(this.historyTarget!);
      else this.history.undo(this.historyTarget!);
    } finally {
      this.currentHistoryAction = null;
    }
  }

  /**
   * Detach pre-existing redo entries before an atomic action. Yjs normally
   * clears redo on the first tracked write; detaching preserves unrelated
   * history until the action outcome is known.
   */
  beginAtomicRedoScope(label?: string, origin?: unknown): AtomicRedoScope {
    const scope = {
      stackItems: this.manager.redoStack.splice(0),
      baselineUndoLength: this.undoStackLength,
      settled: false,
      history: this.history.beginScope(label, origin),
    };
    this.currentAtomicScope = scope;
    return scope;
  }

  /** Exact top-level atomic scope while its commit/rollback outcome is pending. */
  get activeAtomicHistoryScope(): AtomicRedoScope | null {
    return this.currentAtomicScope;
  }

  /** Observe the real `AtomicContext` outcome without labels or timing guesses. */
  subscribeAtomicHistoryLifecycle(
    handler: AtomicHistoryLifecycleHandler,
  ): () => void {
    this.atomicLifecycleHandlers.add(handler);
    return () => this.atomicLifecycleHandlers.delete(handler);
  }

  /** @internal A successful new action invalidates the detached redo branch. */
  commitAtomicRedoScope(scope: AtomicRedoScope): void {
    this.assertOpenRedoScope(scope);
    this.clearRedo();
    this.manager.redoStack.push(...scope.stackItems);
    this.clearRedo();
    scope.settled = true;
    this.history.commitScope(scope.history);
    this.finishAtomicScope(scope, 'committed');
  }

  /** @internal A failed action discards only its inverse items and restores prior redo. */
  rollbackAtomicRedoScope(scope: AtomicRedoScope): void {
    this.assertOpenRedoScope(scope);
    this.clearRedo();
    this.manager.redoStack.push(...scope.stackItems);
    scope.settled = true;
    this.history.rollbackScope(scope.history);
    this.finishAtomicScope(scope, 'rolled-back');
  }

  private finishAtomicScope(
    scope: AtomicRedoScope,
    outcome: AtomicHistoryLifecycleEvent['outcome'],
  ): void {
    if (this.currentAtomicScope === scope) this.currentAtomicScope = null;
    this.trimUndoStack();
    this.syncShadow();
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

  private trimUndoStack(): void {
    if (this.currentAtomicScope !== null) return;
    const stack = this.manager.undoStack;
    if (stack.length > UNDO_STACK_LIMIT) {
      stack.splice(0, stack.length - UNDO_STACK_LIMIT);
    }
  }

  /** Shadow mode: the manager's stacks hold exactly the linked entries. */
  private syncShadow(): void {
    if (this.driver !== 'yjs') return;
    this.history.syncWith(this.manager.undoStack, this.manager.redoStack);
  }

  private assertOpenRedoScope(scope: AtomicRedoScope): void {
    if (scope.settled) throw new Error('Atomic redo scope is already settled');
  }

  /** Drop all redo entries without touching undo history. */
  clearRedo(): void {
    // Yjs UndoManager.clear(clearUndoStack=true, clearRedoStack=true).
    // We want to clear ONLY redo — explicitly pass false for undo.
    this.manager.clear(false, true);
    this.history.clearRedo();
  }

  /** Drop all undo and redo entries. */
  clear(): void {
    this.manager.clear(true, true);
    this.history.clear();
  }

  canUndo(): boolean {
    if (this.driver === 'history') return this.history.undoDepth > 0;
    return this.manager.undoStack.length > 0;
  }

  canRedo(): boolean {
    if (this.driver === 'history') return this.history.redoDepth > 0;
    return this.manager.redoStack.length > 0;
  }

  /** Current undo stack depth. Used as a baseline by atomic rollback. */
  get undoStackLength(): number {
    if (this.driver === 'history') return this.history.undoDepth;
    return this.manager.undoStack.length;
  }

  /** Label of the item currently at the top of the undo stack, or
   *  `undefined` if none was attached. Useful for surfacing "Undo X" in UI. */
  peekUndoLabel(): string | undefined {
    if (this.driver === 'history') return this.history.peekUndo()?.label;
    const top = this.manager.undoStack[this.manager.undoStack.length - 1] as
      | UndoStackItem
      | undefined;
    return top?.meta.get('label') as string | undefined;
  }

  /** Origin the top undo entry was written under, when it was a labelled one. */
  peekUndoOrigin(): unknown {
    if (this.driver === 'history') return this.history.peekUndo()?.origin;
    const stack = this.manager.undoStack;
    return stack[stack.length - 1]?.meta.get('origin');
  }

  /** How many undo entries were written under an origin `matches` accepts. */
  countUndoEntries(matches: (origin: unknown) => boolean): number {
    if (this.driver === 'history')
      return this.history.undoEntries().filter((entry) => matches(entry.origin))
        .length;
    let count = 0;
    for (const item of this.manager.undoStack) {
      if (matches(item.meta.get('origin'))) count += 1;
    }
    return count;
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
    if (this.driver === 'history') return this.history.peekRedo()?.label;
    const top = this.manager.redoStack[this.manager.redoStack.length - 1] as
      | UndoStackItem
      | undefined;
    return top?.meta.get('label') as string | undefined;
  }

  /** The entry at the top of the undo stack, to address that exact entry later. */
  peekUndoEntry(): UndoStackItem | undefined {
    if (this.driver === 'history') return this.history.peekUndo();
    return this.manager.undoStack[this.manager.undoStack.length - 1];
  }

  /**
   * Give an entry the label that became known only after it was written.
   * False when the entry has left the undo stack (undone or trimmed).
   */
  relabel(entry: UndoStackItem, label: string): boolean {
    if (this.driver === 'history')
      return this.history.relabel(entry as HistoryEntry, label);
    if (!this.manager.undoStack.includes(entry as NativeUndoStackItem))
      return false;
    entry.meta.set('label', label);
    this.history.relabelLinked(entry, label);
    return true;
  }

  /**
   * Subscribe to stack-item lifecycle events. Consumers use this to attach
   * sidecar metadata (e.g. selection snapshots) onto stack items so they can
   * be restored on undo/redo. Returns an unsubscribe function.
   */
  on(event: UndoEventType, handler: UndoEventHandler): () => void {
    // Each subscriber hears whichever history is performing undo; the other
    // keeps recording silently.
    const fromYjs = (e: UndoEvent) => {
      if (this.driver === 'yjs') handler(e);
    };
    const offHistory = this.history.on(
      event === 'stack-item-added' ? 'added' : 'popped',
      (e: HistoryEvent) => {
        if (this.driver === 'history')
          handler({ stackItem: e.entry, origin: e.origin, type: e.type });
      },
    );
    this.manager.on(event, fromYjs as unknown as (e: unknown) => void);
    const key = `${event}`;
    let byHandler = this.subscriptions.get(key);
    if (!byHandler) this.subscriptions.set(key, (byHandler = new Map()));
    const offs = byHandler.get(handler) ?? new Set<() => void>();
    byHandler.set(handler, offs);
    const off = () => {
      this.manager.off(event, fromYjs as unknown as (e: unknown) => void);
      offHistory();
      offs.delete(off);
    };
    offs.add(off);
    return off;
  }

  off(event: UndoEventType, handler: UndoEventHandler): void {
    for (const off of [...(this.subscriptions.get(event)?.get(handler) ?? [])])
      off();
  }

  private readonly subscriptions = new Map<
    string,
    Map<UndoEventHandler, Set<() => void>>
  >();

  destroy(): void {
    this.atomicLifecycleHandlers.clear();
    this.currentAtomicScope = null;
    this.manager.destroy();
  }
}

function extractLabel(origin: unknown): string | undefined {
  if (!origin || typeof origin !== 'object') return undefined;
  const label = (origin as LocalOrigin).label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}
