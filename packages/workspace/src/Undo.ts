/**
 * Thin wrapper over `Y.UndoManager`. Reponsibilities:
 *
 * 1. Scope assembly — takes the top-level Y.Maps that should participate in
 *    undo (nodes per page, sets, modes, collections, meta).
 * 2. Origin tracking — only tracks transactions whose origin is the passed
 *    `workspaceDoc` instance (§4.6).
 * 3. Metadata labels — `pushLabel(label)` is called just before a mutation;
 *    `stack-item-added` handler attaches the pending label to the new entry.
 * 4. Stack trim — `undoStack` is capped at `UNDO_STACK_LIMIT = 100`.
 *    (Yjs clears `redoStack` automatically on the next tracked write.)
 * 5. Explicit boundary — `stopCapturing()` exposed for gesture-end / blur
 *    wiring (§7.3 coalesce boundary mapping).
 */

import * as Y from 'yjs';

export const UNDO_STACK_LIMIT = 100;
const CAPTURE_TIMEOUT = 500;

export class Undo {
  private readonly manager: Y.UndoManager;
  private pendingLabel: string | null = null;

  constructor(scope: Y.AbstractType<unknown> | Y.AbstractType<unknown>[], trackedOrigin: object) {
    this.manager = new Y.UndoManager(scope, {
      trackedOrigins: new Set([trackedOrigin]),
      captureTimeout: CAPTURE_TIMEOUT,
    });

    this.manager.on('stack-item-added', (event: { stackItem: { meta: Map<string, unknown> } }) => {
      if (this.pendingLabel) {
        event.stackItem.meta.set('label', this.pendingLabel);
        this.pendingLabel = null;
      }
      // Trim undoStack to prevent unbounded growth (§7.5). Splice is O(n)
      // vs `while shift()` which is O(n²) amortized across a burst.
      const stack = this.manager.undoStack;
      if (stack.length > UNDO_STACK_LIMIT) {
        stack.splice(0, stack.length - UNDO_STACK_LIMIT);
      }
    });
  }

  /** Attach a label to the next undo entry. Cleared on first capture.
   *  Forces a step boundary via `stopCapturing` so the labeled mutation
   *  doesn't merge with whatever was previously captured. */
  pushLabel(label: string): void {
    this.manager.stopCapturing();
    this.pendingLabel = label;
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

  canUndo(): boolean {
    return this.manager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.manager.redoStack.length > 0;
  }

  destroy(): void {
    this.manager.destroy();
  }
}
