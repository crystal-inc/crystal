/**
 * Installs Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z / Ctrl+Y global listeners that call
 * `doc.undo.undo()` / `doc.undo.redo()`. Mount ONCE at the editor root.
 *
 * Skips the event when focus is on an editable element (inputs, textareas,
 * contenteditable regions) so typing in the properties panel or layers
 * panel keeps native undo.
 */

import type { WorkspaceDoc } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react/useMountEffect';

export function useUndoKeyboard(doc: WorkspaceDoc): void {
  useMountEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA')
      ) {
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
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
}
