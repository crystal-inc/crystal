/**
 * Thin wrapper over `Y.UndoManager`. Responsibilities:
 *
 * 1. Scope assembly — takes the top-level Y.Maps that should participate in
 *    undo (nodes per page, sets, modes, collections, activeModes,
 *    setStatuses, meta).
 * 2. Origin tracking — only tracks transactions whose origin is registered
 *    via `trackedOrigins` (§4.6). `WorkspaceDoc` passes itself in at
 *    construction; labeled transactions temporarily register a transient
 *    `LocalOrigin` object (see `WorkspaceDoc.labeledTransact`).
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

export type UndoEventHandler = (event: UndoEvent) => void;

interface ManagerInternals {
  currStackItem: UndoStackItem | null;
}

export class Undo {
  private readonly manager: Y.UndoManager;

  constructor(scope: Y.AbstractType<unknown> | Y.AbstractType<unknown>[], trackedOrigin: object) {
    this.manager = new Y.UndoManager(scope, {
      trackedOrigins: new Set([trackedOrigin]),
      captureTimeout: CAPTURE_TIMEOUT,
    });

    this.manager.on('stack-item-added', (event: { stackItem: UndoStackItem; origin: unknown }) => {
      // During undo/redo, Yjs creates a fresh stack item on the opposite
      // stack with origin=UndoManager itself. Carry the label from the
      // currently-being-popped item (`manager.currStackItem`) so redoing
      // later still surfaces the original label in the UI.
      const inferred = (this.manager as unknown as ManagerInternals).currStackItem?.meta.get('label');
      const fromPopped = typeof inferred === 'string' ? inferred : undefined;
      const label = extractLabel(event.origin) ?? fromPopped;
      if (label) event.stackItem.meta.set('label', label);
      // Trim undoStack to prevent unbounded growth (§7.5). Splice is O(n)
      // vs `while shift()` which is O(n²) amortized across a burst.
      const stack = this.manager.undoStack;
      if (stack.length > UNDO_STACK_LIMIT) {
        stack.splice(0, stack.length - UNDO_STACK_LIMIT);
      }
    });
  }

  /** Register a transient origin with the UndoManager so a transaction using
   *  that origin is tracked as an undoable local edit. Used by
   *  `WorkspaceDoc.labeledTransact` to pass a `LocalOrigin` through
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
  addToScope(scope: Y.AbstractType<unknown>): void {
    this.manager.addToScope(scope);
  }

  undo(): void {
    this.manager.undo();
  }

  redo(): void {
    this.manager.redo();
  }

  /** Drop all redo entries. Used by atomic rollback after the undo loop
   *  to prevent the inverse operations from being redoable. */
  clearRedo(): void {
    // Yjs UndoManager.clear(clearUndoStack=true, clearRedoStack=true).
    // We want to clear ONLY redo — explicitly pass false for undo.
    this.manager.clear(false, true);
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

  /** Label of the item currently at the top of the redo stack. */
  peekRedoLabel(): string | undefined {
    const top = this.manager.redoStack[this.manager.redoStack.length - 1] as
      | UndoStackItem
      | undefined;
    return top?.meta.get('label') as string | undefined;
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
    this.manager.destroy();
  }
}

function extractLabel(origin: unknown): string | undefined {
  if (!origin || typeof origin !== 'object') return undefined;
  const label = (origin as LocalOrigin).label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}
