import { create } from 'zustand';
import type * as Y from 'yjs';
import { mountTextEditor, type MountedEditor } from './EditorMount';
import type { TextPreset } from '@repo/engine/nodes';

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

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
    onExit: () => void,
  ): void;

  unmount(): void;
}

export const useTextEditMode = create<TextEditModeState>((set, get) => ({
  mountedEditor: null,
  editingNodeId: null,
  pendingFocusRaf: null,

  mount(nodeId, hostElement, fragment, preset, onExit) {
    console.log('[text-editmode] mount', { nodeId, hostElement: hostElement?.tagName, hostRect: hostElement?.getBoundingClientRect?.() });
    // Clean up any previously mounted editor first (also cancels any pending RAF).
    get().unmount();

    const editor = mountTextEditor({ fragment, preset, hostElement, onExit });
    console.log('[text-editmode] editor created');

    // Cancel any leftover RAF before scheduling a new one (defensive — unmount
    // above should have cleared it, but guard against re-entrancy).
    const { pendingFocusRaf } = get();
    if (pendingFocusRaf !== null) cancelAnimationFrame(pendingFocusRaf);

    // Focus after mounting so the browser receives keyboard events.
    const rafId = requestAnimationFrame(() => {
      console.log('[text-editmode] about to call view.focus');
      editor.view.focus();
      console.log('[text-editmode] view.focus called', { activeElement: document.activeElement?.tagName, isPMFocused: document.activeElement === editor.view.dom });
      set({ pendingFocusRaf: null });
    });

    set({ mountedEditor: editor, editingNodeId: nodeId, pendingFocusRaf: rafId });
  },

  unmount() {
    const { mountedEditor, editingNodeId, pendingFocusRaf } = get();
    console.log('[text-editmode] unmount', { editingNodeId, hasMountedEditor: !!mountedEditor });
    // Cancel the pending focus RAF before destroying so we never call
    // view.focus() on an already-destroyed editor (React strict-mode scenario).
    if (pendingFocusRaf !== null) cancelAnimationFrame(pendingFocusRaf);
    if (!mountedEditor) {
      set({ pendingFocusRaf: null });
      return;
    }

    mountedEditor.destroy();
    console.log('[text-editmode] editor destroyed');
    set({ mountedEditor: null, editingNodeId: null, pendingFocusRaf: null });
  },
}));
