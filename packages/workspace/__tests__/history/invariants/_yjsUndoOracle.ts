/**
 * The oracle of the history differential test: undo performed by
 * `Y.UndoManager`, as production did before the history manager took over
 * (the previous `Undo`'s Yjs path, kept here only as a reference to compare
 * against). Installed per document through `WorkspaceTesting.openFromUpdate`'s
 * undo factory; nothing in `src/` constructs a `Y.UndoManager` any more.
 *
 * Not ported: the old rollback's remote-scaffold machinery (`deleteFilter`
 * and the page/group metadata journal). The differential test rolls back
 * only synchronous actions, which no remote write can interleave with.
 */
import * as Y from 'yjs';
import type { HistoryBatch } from '@repo/engine/history';
import {
  Undo,
  type AtomicHistoryScope,
  type HistoryAmendment,
  type HistoryReceipt,
  type HistoryTransactionKind,
  type LocalHistoryEffect,
  type UndoEvent,
  type UndoEventHandler,
  type UndoEventType,
  type UndoHistoryBinding,
  type UndoHistoryAction,
  type UndoStackItem,
} from '../../../src/undo/Undo';
import type { WorkspaceUndoFactory } from '../../../src/design-document/WorkspaceDoc';
import { installTextBodyUndo, popTextOnlyItem } from './_yjsOracleTextBodies';

type NativeItem = Y.UndoManager['redoStack'][number];

interface Internals {
  currStackItem: NativeItem | null;
  lastChange: number;
  captureTimeout: number;
}

interface Sidecar {
  currentItem: NativeItem;
  readonly amendments: HistoryAmendment[];
}

interface OracleScope extends AtomicHistoryScope {
  readonly stackItems: NativeItem[];
  readonly baselineUndoLength: number;
}

function labelOf(origin: unknown): string | undefined {
  if (!origin || typeof origin !== 'object') return undefined;
  const label = (origin as { label?: unknown }).label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}

export class YjsOracleUndo extends Undo {
  readonly manager: Y.UndoManager;
  /** The top item before the last undo / redo, and the item it popped. */
  lastAction: { top: NativeItem | null; popped: NativeItem | null } | null =
    null;
  /** An undone text edit belonged to a removed body incarnation (a Yjs defect). */
  lostTextRevert = false;
  private readonly sidecars = new WeakMap<NativeItem, Sidecar>();
  private readonly receiptsByItem = new WeakMap<NativeItem, HistoryReceipt>();
  private readonly localItems = new WeakSet<NativeItem>();
  private pendingError: { error: unknown } | null = null;
  private action: UndoHistoryAction | null = null;
  private scope: OracleScope | null = null;
  private schedule: (action: () => void) => Promise<void> = (action) => {
    action();
    return Promise.resolve();
  };

  constructor(
    trackedOrigin: object,
    binding: UndoHistoryBinding,
    roots: ReadonlyMap<string, Y.AbstractType<any>>,
  ) {
    super(trackedOrigin, binding);
    this.manager = new Y.UndoManager([...roots.values()], {
      trackedOrigins: new Set([trackedOrigin]),
      captureTimeout: 500,
    });
    installTextBodyUndo(this.manager, () => {
      this.lostTextRevert = true;
    });
    this.manager.on(
      'stack-item-added',
      (event: { stackItem: NativeItem; origin: unknown }) => {
        const popped = (this.manager as unknown as Internals).currStackItem;
        const inherited = popped?.meta.get('label');
        const label =
          labelOf(event.origin) ??
          (typeof inherited === 'string' ? inherited : undefined) ??
          (this.scope ? labelOf(this.scope.history.origin) : undefined);
        if (label) event.stackItem.meta.set('label', label);
        const origin = popped?.meta.get('origin');
        if (origin !== undefined) event.stackItem.meta.set('origin', origin);
        else if (labelOf(event.origin) !== undefined)
          event.stackItem.meta.set('origin', event.origin);
        else if (this.scope)
          event.stackItem.meta.set('origin', this.scope.history.origin);
        const sidecar = popped ? this.sidecars.get(popped) : undefined;
        if (popped && sidecar) {
          sidecar.currentItem = event.stackItem;
          this.sidecars.set(event.stackItem, sidecar);
          const receipt = this.receiptsByItem.get(popped);
          if (receipt) this.receiptsByItem.set(event.stackItem, receipt);
        }
        this.trim();
      },
    );
    this.manager.on('stack-item-popped', (event: UndoEvent) => {
      const item = event.stackItem as NativeItem;
      if (this.lastAction) this.lastAction.popped = item;
      const sidecar = this.sidecars.get(item);
      if (!sidecar) return;
      const amendments =
        event.type === 'undo' ? [...sidecar.amendments].reverse() : sidecar.amendments;
      for (const amendment of amendments) {
        try {
          if (event.type === 'undo') amendment.revert();
          else amendment.apply();
        } catch (error) {
          this.pendingError ??= { error };
        }
      }
    });
  }

  static factory: WorkspaceUndoFactory = (origin, binding, _ydoc, roots) =>
    new YjsOracleUndo(origin, binding, roots);

  override createHistoryReceipt(
    origin: object,
    runUntracked: (effect: () => void) => void,
  ): HistoryReceipt {
    const matches = this.manager.undoStack.filter(
      (item) => item.meta.get('origin') === origin,
    );
    if (matches.length !== 1)
      throw new Error(
        `Expected exactly one undo item for the supplied action origin, found ${matches.length}`,
      );
    const item = matches[0]!;
    const existing = this.receiptsByItem.get(item);
    if (existing) return existing;
    const state = this.sidecars.get(item) ?? { currentItem: item, amendments: [] };
    this.sidecars.set(item, state);
    const receipt: HistoryReceipt = Object.freeze({
      amend: (amendment: HistoryAmendment) => {
        if (!this.manager.undoStack.includes(state.currentItem))
          throw new Error('History receipt does not refer to an applied undo item');
        const effect = {
          apply: () => runUntracked(amendment.apply),
          revert: () => runUntracked(amendment.revert),
        };
        state.amendments.push(effect);
        effect.apply();
      },
    });
    this.receiptsByItem.set(item, receipt);
    return receipt;
  }

  override addTrackedOrigin(origin: unknown): void {
    this.manager.trackedOrigins.add(origin);
  }

  override removeTrackedOrigin(origin: unknown): void {
    this.manager.trackedOrigins.delete(origin);
  }

  override stopCapturing(): void {
    this.manager.stopCapturing();
  }

  override isHistoryOrigin(origin: unknown): boolean {
    return origin === this.manager;
  }

  override classifyHistoryTransaction(): HistoryTransactionKind {
    return null;
  }

  override recordHistoryBatch(_batch: HistoryBatch): void {}

  override setHistoryActionScheduler(
    scheduler: (action: () => void) => Promise<void>,
  ): void {
    this.schedule = scheduler;
  }

  override undoAsync(): Promise<void> {
    return this.schedule(() => this.run('undo'));
  }

  override redoAsync(): Promise<void> {
    return this.schedule(() => this.run('redo'));
  }

  override get activeHistoryAction(): UndoHistoryAction | null {
    return this.action;
  }

  override recordLocalEffect(effect: LocalHistoryEffect, origin: unknown): void {
    const internals = this.manager as unknown as Internals;
    const stack = this.manager.undoStack;
    const scope = this.scope;
    const now = Date.now();
    const top = stack[stack.length - 1];
    const joinsTop = scope
      ? stack.length > scope.baselineUndoLength
      : internals.lastChange > 0 && now - internals.lastChange < internals.captureTimeout;
    if (top && joinsTop) {
      this.attach(top, effect);
      return;
    }
    if (!scope) this.manager.clear(false, true);
    const item = this.localItem();
    stack.push(item);
    this.attach(item, effect);
    internals.lastChange = now;
    this.emit('stack-item-added', { stackItem: item, origin, type: 'undo' });
  }

  private attach(item: NativeItem, effect: LocalHistoryEffect): void {
    let state = this.sidecars.get(item);
    if (!state) this.sidecars.set(item, (state = { currentItem: item, amendments: [] }));
    state.amendments.push(effect);
  }

  private localItem(): NativeItem {
    const item = {
      insertions: Y.createDeleteSet(),
      deletions: Y.createDeleteSet(),
      meta: new Map(),
    } as unknown as NativeItem;
    this.localItems.add(item);
    return item;
  }

  private isLocalOnly(item: NativeItem): boolean {
    return (
      this.localItems.has(item) &&
      item.insertions.clients.size === 0 &&
      item.deletions.clients.size === 0
    );
  }

  private emit(name: UndoEventType, event: UndoEvent): void {
    (this.manager as unknown as { emit(n: string, a: unknown[]): void }).emit(
      name,
      [{ ...event, changedParentTypes: new Map() }, this.manager],
    );
  }

  private popItem(kind: 'undo' | 'redo'): void {
    const stack = kind === 'undo' ? this.manager.undoStack : this.manager.redoStack;
    let localIndex = -1;
    for (let index = stack.length - 1; index >= 0; index -= 1)
      if (this.isLocalOnly(stack[index]!)) {
        localIndex = index;
        break;
      }
    if (localIndex === stack.length - 1 && localIndex >= 0) {
      this.popLocal(kind);
      return;
    }
    if (popTextOnlyItem(this.manager, kind)) return;
    const hidden = localIndex >= 0 ? stack.splice(0, localIndex + 1) : [];
    let popped: unknown;
    try {
      popped = kind === 'undo' ? this.manager.undo() : this.manager.redo();
    } finally {
      stack.unshift(...hidden);
    }
    if (popped === null && hidden.length > 0) this.popLocal(kind);
  }

  private popLocal(kind: 'undo' | 'redo'): void {
    const internals = this.manager as unknown as Internals;
    const from = kind === 'undo' ? this.manager.undoStack : this.manager.redoStack;
    const to = kind === 'undo' ? this.manager.redoStack : this.manager.undoStack;
    const popped = from.pop()!;
    const counterpart = this.localItem();
    if (kind === 'undo') this.manager.stopCapturing();
    internals.currStackItem = popped;
    try {
      to.push(counterpart);
      this.emit('stack-item-added', {
        stackItem: counterpart,
        origin: this.manager,
        type: kind === 'undo' ? 'redo' : 'undo',
      });
      this.emit('stack-item-popped', { stackItem: popped, origin: this.manager, type: kind });
    } finally {
      internals.currStackItem = null;
    }
  }

  private run(action: UndoHistoryAction): void {
    this.action = action;
    this.pendingError = null;
    const kind = action === 'redo' ? 'redo' : 'undo';
    const stack = kind === 'undo' ? this.manager.undoStack : this.manager.redoStack;
    this.lastAction = { top: stack[stack.length - 1] ?? null, popped: null };
    try {
      this.popItem(kind);
      const failure = this.pendingError as { error: unknown } | null;
      if (failure) throw failure.error;
    } finally {
      this.action = null;
      this.pendingError = null;
    }
  }

  override beginAtomicScope(label?: string, origin?: unknown): AtomicHistoryScope {
    const scope: OracleScope = {
      settled: false,
      history: { label, origin } as AtomicHistoryScope['history'],
      stackItems: this.manager.redoStack.splice(0),
      baselineUndoLength: this.manager.undoStack.length,
    };
    this.scope = scope;
    return scope;
  }

  override get activeAtomicHistoryScope(): AtomicHistoryScope | null {
    return this.scope;
  }

  override commitAtomicScope(scope: AtomicHistoryScope): void {
    scope.settled = true;
    this.manager.clear(false, true);
    if (this.scope === scope) this.scope = null;
    this.trim();
  }

  override rollbackAtomicScope(scope: AtomicHistoryScope, invert = true): void {
    const own = scope as OracleScope;
    if (invert)
      while (this.manager.undoStack.length > own.baselineUndoLength) this.run('rollback');
    scope.settled = true;
    this.manager.clear(false, true);
    this.manager.redoStack.push(...own.stackItems);
    if (this.scope === scope) this.scope = null;
    this.manager.stopCapturing();
    this.trim();
  }

  private trim(): void {
    if (this.scope) return;
    const stack = this.manager.undoStack;
    if (stack.length > 100) stack.splice(0, stack.length - 100);
  }

  override clearRedo(): void {
    this.manager.clear(false, true);
  }

  override clear(): void {
    this.manager.clear(true, true);
  }

  override canUndo(): boolean {
    return this.manager.undoStack.length > 0;
  }

  override canRedo(): boolean {
    return this.manager.redoStack.length > 0;
  }

  override get undoStackLength(): number {
    return this.manager.undoStack.length;
  }

  override undoEntries(): readonly UndoStackItem[] {
    return this.manager.undoStack;
  }

  override redoEntries(): readonly UndoStackItem[] {
    return this.manager.redoStack;
  }

  override peekUndoLabel(): string | undefined {
    return this.manager.undoStack.at(-1)?.meta.get('label') as string | undefined;
  }

  override peekRedoLabel(): string | undefined {
    return this.manager.redoStack.at(-1)?.meta.get('label') as string | undefined;
  }

  override peekUndoOrigin(): unknown {
    return this.manager.undoStack.at(-1)?.meta.get('origin');
  }

  override peekUndoEntry(): UndoStackItem | undefined {
    return this.manager.undoStack.at(-1);
  }

  override countUndoEntries(matches: (origin: unknown) => boolean): number {
    return this.manager.undoStack.filter((item) => matches(item.meta.get('origin')))
      .length;
  }

  override relabel(entry: UndoStackItem, label: string): boolean {
    if (!this.manager.undoStack.includes(entry as NativeItem)) return false;
    entry.meta.set('label', label);
    return true;
  }

  override on(event: UndoEventType, handler: UndoEventHandler): () => void {
    const listener = handler as unknown as (e: unknown) => void;
    this.manager.on(event, listener);
    return () => this.manager.off(event, listener);
  }

  override off(event: UndoEventType, handler: UndoEventHandler): void {
    this.manager.off(event, handler as unknown as (e: unknown) => void);
  }

  override destroy(): void {
    this.manager.destroy();
    super.destroy();
  }
}
