import { create } from 'zustand';
import type * as Y from 'yjs';
import { mountTextEditor, type MountedEditor } from './EditorMount';
import {
  setActiveTextEditingContext,
  clearActiveTextEditingContext,
} from './activeContext';
import type { TextPreset } from '@repo/engine/nodes';

interface TextEditModeState {
  mountedEditor: MountedEditor | null;
  /** id of the node currently being edited */
  editingNodeId: string | null;
  /** handle returned by requestAnimationFrame for the pending focus call */
  pendingFocusRaf: number | null;

  mount(
    nodeId: string,
    hostElement: HTMLElement,
    fragment: Y.XmlFragment,
    preset: TextPreset,
    autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both',
    onExit: () => void,
    onUndo: () => void,
    onRedo: () => void,
    /** Shared workspace UndoManager — null only when no doc is available. */
    undoManager: Y.UndoManager | null,
    /**
     * `'all'` (default) selects the whole doc on mount — text-tool / double-click
     * UX. `'preserve'` leaves PM's default selection in place — used for
     * Yjs-driven re-mount (undo restoring editing) so yUndoBridge can restore
     * the typing-time caret without being stomped.
     */
    initialSelection?: 'all' | 'preserve',
  ): void;

  unmount(): void;
}

export const useTextEditMode = create<TextEditModeState>((set, get) => ({
  mountedEditor: null,
  editingNodeId: null,
  pendingFocusRaf: null,

  mount(nodeId, hostElement, fragment, preset, autoResize, onExit, onUndo, onRedo, undoManager, initialSelection) {
    // Clean up any previously mounted editor first (also cancels any pending RAF).
    get().unmount();

    const editor = mountTextEditor({ nodeId, fragment, preset, autoResize, hostElement, onExit, onUndo, onRedo, undoManager, initialSelection });
    setActiveTextEditingContext({ view: editor.view, fragment });

    // Cancel any leftover RAF before scheduling a new one (defensive — unmount
    // above should have cleared it, but guard against re-entrancy).
    const { pendingFocusRaf } = get();
    if (pendingFocusRaf !== null) cancelAnimationFrame(pendingFocusRaf);

    // Defer focus by TWO animation frames so:
    // 1. React commits any pending re-renders triggered by the text geometry stage
    //    writing back the initial measured size to the node's transform.
    // 2. The host div's style attributes stabilize before the contenteditable
    //    inside gains focus. Browsers can lose focus on a contenteditable when
    //    its parent's style updates during/right-after focus acquisition.
    //
    // Single RAF was insufficient — the auto-resize tick + position effect
    // fire AFTER the first RAF but BEFORE the typical first user keystroke,
    // creating a focus-loss race when the user types immediately.
    const raf1 = requestAnimationFrame(() => {
      const raf2 = requestAnimationFrame(() => {
        editor.view.focus();
        set({ pendingFocusRaf: null });
      });
      set({ pendingFocusRaf: raf2 });
    });

    set({ mountedEditor: editor, editingNodeId: nodeId, pendingFocusRaf: raf1 });
  },

  unmount() {
    const { mountedEditor, pendingFocusRaf } = get();
    // Cancel the pending focus RAF before destroying so we never call
    // view.focus() on an already-destroyed editor (React strict-mode scenario).
    if (pendingFocusRaf !== null) cancelAnimationFrame(pendingFocusRaf);
    if (!mountedEditor) {
      clearActiveTextEditingContext();
      set({ pendingFocusRaf: null });
      return;
    }

    mountedEditor.destroy();
    clearActiveTextEditingContext();
    set({ mountedEditor: null, editingNodeId: null, pendingFocusRaf: null });
  },
}));
