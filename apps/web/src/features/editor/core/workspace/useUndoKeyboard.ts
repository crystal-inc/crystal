/**
 * Installs Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z / Ctrl+Y global listeners that call
 * `doc.undo.undo()` / `doc.undo.redo()`. Mount ONCE at the editor root.
 *
 * Skips form inputs (INPUT/TEXTAREA) so typing in the properties / layers
 * panels keeps native undo. The canvas PM editor (contenteditable DIV) is
 * intentionally NOT skipped — PM doesn't ship its own history plugin in our
 * setup, so we forward Cmd+Z to workspace undo, which batches consecutive
 * keystrokes via Yjs UndoManager's captureTimeout (500 ms by default).
 */

import type { WorkspaceDoc } from '@repo/workspace';
import { useKeyDown } from '@repo/shared/react';
import { useCallback } from 'react';

export function useUndoKeyboard(doc: WorkspaceDoc): void {
  useKeyDown(useCallback((e: KeyboardEvent) => {
    // Skip INPUT/TEXTAREA (panel form fields keep native undo). DO NOT skip
    // contentEditable — the canvas PM text editor is a contentEditable but
    // doesn't ship its own history plugin; we forward Cmd+Z to workspace
    // undo, which batches consecutive keystrokes via Yjs UndoManager's
    // captureTimeout (~500ms). Bypassing `isTypingInInput` here is
    // intentional — the canonical helper skips contentEditable too.
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }
    const meta = e.metaKey || e.ctrlKey;
    if (!meta) return;
    if (e.key === 'z' && !e.shiftKey) {
      e.preventDefault();
      doc.undo.undo();
    } else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') {
      e.preventDefault();
      doc.undo.redo();
    }
  }, [doc]));
}
