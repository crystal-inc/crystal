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
 * undo-stack boundary, while its atomic history scope groups all transactions
 * regardless of elapsed time — so two fast consecutive gestures land as TWO separate undo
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
}

type NativeUndoStackItem = Y.UndoManager['redoStack'][number];

interface HistoryReceiptState {
  currentItem: NativeUndoStackItem;
  readonly amendments: HistoryAmendment[];
}

/** @internal Redo history detached for one atomic action. */
export interface AtomicRedoScope {
  readonly stackItems: NativeUndoStackItem[];
  settled: boolean;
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
  private pendingHistoryError: unknown;
  private hasPendingHistoryError = false;
  private currentHistoryAction: UndoHistoryAction | null = null;
  private currentAtomicScope: AtomicRedoScope | null = null;
  /** One active action owns the temporary capture policy; settling or terminal
   * teardown restores the ordinary typing policy before releasing that owner. */
  private captureTimeoutBeforeAtomic: number | null = null;
  private readonly atomicLifecycleHandlers =
    new Set<AtomicHistoryLifecycleHandler>();
  private scheduleHistoryAction: HistoryActionScheduler = (action) => {
    action();
    return Promise.resolve();
  };

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- required by Y.UndoManager's scope API.
    scope: Y.AbstractType<any> | Y.AbstractType<any>[],
    trackedOrigin: object,
  ) {
    this.manager = new Y.UndoManager(scope, {
      trackedOrigins: new Set([trackedOrigin]),
      captureTimeout: CAPTURE_TIMEOUT,
    });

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

        // Open atomic actions still need every new entry and the full prior
        // stack for rollback. Enforce the cap only once their outcome settles.
        this.trimUndoStack();
      },
    );
    this.manager.on('stack-item-popped', (event: UndoEvent) => {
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
      amend: (amendment: HistoryAmendment) =>
        this.amendHistory(receipt, {
          apply: () => runUntracked(amendment.apply),
          revert: () => runUntracked(amendment.revert),
        }),
    });
    const state: HistoryReceiptState = {
      currentItem: item,
      amendments: [],
    };
    this.receiptStates.set(receipt, state);
    this.sidecars.set(item, state);
    this.receiptsByItem.set(item, receipt);
    return receipt;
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

  private runHistoryAction(action: UndoHistoryAction): void {
    this.currentHistoryAction = action;
    this.pendingHistoryError = undefined;
    this.hasPendingHistoryError = false;
    try {
      if (action === 'undo' || action === 'rollback') this.manager.undo();
      else this.manager.redo();

      // Sidecar effects run from Yjs' synchronous `stack-item-popped` event.
      // Surface the first failure only after Yjs has cleared `currStackItem`.
      if (this.hasPendingHistoryError) throw this.pendingHistoryError;
    } finally {
      this.currentHistoryAction = null;
      this.pendingHistoryError = undefined;
      this.hasPendingHistoryError = false;
    }
  }

  /**
   * Detach pre-existing redo entries before an atomic action. Yjs normally
   * clears redo on the first tracked write; detaching preserves unrelated
   * history until the action outcome is known.
   */
  beginAtomicRedoScope(): AtomicRedoScope {
    const scope = {
      stackItems: this.manager.redoStack.splice(0),
      settled: false,
    };
    this.currentAtomicScope = scope;
    this.captureTimeoutBeforeAtomic = this.manager.captureTimeout;
    this.manager.captureTimeout = Number.POSITIVE_INFINITY;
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
    try {
      this.clearRedo();
      this.manager.redoStack.push(...scope.stackItems);
      this.clearRedo();
      scope.settled = true;
      this.finishAtomicScope(scope, 'committed');
    } finally {
      this.restoreAtomicCaptureTimeout(scope);
    }
  }

  /** @internal A failed action discards only its inverse items and restores prior redo. */
  rollbackAtomicRedoScope(scope: AtomicRedoScope): void {
    this.assertOpenRedoScope(scope);
    try {
      this.clearRedo();
      this.manager.redoStack.push(...scope.stackItems);
      scope.settled = true;
      this.finishAtomicScope(scope, 'rolled-back');
    } finally {
      this.restoreAtomicCaptureTimeout(scope);
    }
  }

  private finishAtomicScope(
    scope: AtomicRedoScope,
    outcome: AtomicHistoryLifecycleEvent['outcome'],
  ): void {
    if (this.currentAtomicScope === scope) {
      this.restoreAtomicCaptureTimeout(scope);
      this.currentAtomicScope = null;
    }
    this.trimUndoStack();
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

  private restoreAtomicCaptureTimeout(scope: AtomicRedoScope): void {
    if (
      this.currentAtomicScope !== scope ||
      this.captureTimeoutBeforeAtomic === null
    )
      return;
    this.manager.captureTimeout = this.captureTimeoutBeforeAtomic;
    this.captureTimeoutBeforeAtomic = null;
  }

  private trimUndoStack(): void {
    if (this.currentAtomicScope !== null) return;
    const stack = this.manager.undoStack;
    if (stack.length > UNDO_STACK_LIMIT) {
      stack.splice(0, stack.length - UNDO_STACK_LIMIT);
    }
  }

  private assertOpenRedoScope(scope: AtomicRedoScope): void {
    if (scope.settled) throw new Error('Atomic redo scope is already settled');
  }

  /** Drop all redo entries without touching undo history. */
  clearRedo(): void {
    // Yjs UndoManager.clear(clearUndoStack=true, clearRedoStack=true).
    // We want to clear ONLY redo — explicitly pass false for undo.
    this.manager.clear(false, true);
  }

  /** Drop all undo and redo entries. */
  clear(): void {
    this.manager.clear(true, true);
  }

  canUndo(): boolean {
    return this.manager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.manager.redoStack.length > 0;
  }

  /** Current undo stack depth. Used as a baseline by atomic rollback. */
  get undoStackLength(): number {
    return this.manager.undoStack.length;
  }

  /** Label of the item currently at the top of the undo stack, or
   *  `undefined` if none was attached. Useful for surfacing "Undo X" in UI. */
  peekUndoLabel(): string | undefined {
    const top = this.manager.undoStack[this.manager.undoStack.length - 1] as
      | UndoStackItem
      | undefined;
    return top?.meta.get('label') as string | undefined;
  }

  /** Origin the top undo entry was written under, when it was a labelled one. */
  peekUndoOrigin(): unknown {
    const stack = this.manager.undoStack;
    return stack[stack.length - 1]?.meta.get('origin');
  }

  /** How many undo entries were written under an origin `matches` accepts. */
  countUndoEntries(matches: (origin: unknown) => boolean): number {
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
    const top = this.manager.redoStack[this.manager.redoStack.length - 1] as
      | UndoStackItem
      | undefined;
    return top?.meta.get('label') as string | undefined;
  }

  /** The entry at the top of the undo stack, to address that exact entry later. */
  peekUndoEntry(): UndoStackItem | undefined {
    return this.manager.undoStack[this.manager.undoStack.length - 1];
  }

  /**
   * Give an entry the label that became known only after it was written.
   * False when the entry has left the undo stack (undone or trimmed).
   */
  relabel(entry: UndoStackItem, label: string): boolean {
    if (!this.manager.undoStack.includes(entry as NativeUndoStackItem))
      return false;
    entry.meta.set('label', label);
    return true;
  }

  /**
   * Subscribe to stack-item lifecycle events. Consumers use this to attach
   * sidecar metadata (e.g. selection snapshots) onto stack items so they can
   * be restored on undo/redo. Returns an unsubscribe function.
   */
  on(event: UndoEventType, handler: UndoEventHandler): () => void {
    this.manager.on(event, handler as unknown as (e: unknown) => void);
    return () => this.off(event, handler);
  }

  off(event: UndoEventType, handler: UndoEventHandler): void {
    this.manager.off(event, handler as unknown as (e: unknown) => void);
  }

  destroy(): void {
    this.atomicLifecycleHandlers.clear();
    if (this.currentAtomicScope !== null)
      this.restoreAtomicCaptureTimeout(this.currentAtomicScope);
    this.currentAtomicScope = null;
    this.manager.destroy();
  }
}

function extractLabel(origin: unknown): string | undefined {
  if (!origin || typeof origin !== 'object') return undefined;
  const label = (origin as LocalOrigin).label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}
