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
 * Yjs UndoManager merge window. Consecutive tracked Yjs transactions within
 * this window collapse into a single undo stack item. Yjs default is 500 ms
 * (originally intended for text editors — group rapid keystrokes into one
 * "burst" undo entry).
 *
 * TODO(drag-merge-bug): direct-manipulation gestures (drag/resize/rotate)
 * SHOULD produce a fresh undo entry every time, no matter how fast the user
 * is — but the current global timeout collapses fast consecutive gestures
 * into one entry. Pressing Cmd+Z reverts to the pre-FIRST-drag position
 * instead of the pre-SECOND-drag. Regression scenario captured in
 * `packages/workspace/__tests__/atomicAction.edge.test.ts` (Category G).
 * Fix direction in next TODO.
 *
 * TODO(captureTimeout-per-operation): right shape is per-operation, not
 * global. Drag/resize/rotate want NO merging (every gesture is a distinct
 * user action). A live-typing path that emits an atomic per keystroke
 * would want merging (group rapid keystrokes into one undo entry). Today
 * text inputs use `useDraftEditor` (commits on blur/Enter — one atomic per
 * commit), so they don't need time-merge in current code, but the per-
 * operation knob is the right primitive if we add a per-keystroke path.
 *
 * Plumbing already in place: `Y.UndoManager.captureTimeout` is a writable
 * property — callers can change it at runtime. Implementation sketch when
 * we tackle this:
 *   • `doc.atomic(label, fn, opts?: { mergeFollowupMs?: number })`
 *   • In `AtomicContext.commit`, set
 *     `manager.captureTimeout = opts.mergeFollowupMs ?? 0`
 *     AND skip `stopCapturing()` when `mergeFollowupMs > 0` (so
 *     `lastChange` stays set and the next tracked write within the window
 *     merges into this atom's stack item).
 *   • Drag/resize/rotate callers leave `mergeFollowupMs` undefined → no
 *     time-merge.
 *   • Live-typing or other merge-friendly atomics pass an explicit value.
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
