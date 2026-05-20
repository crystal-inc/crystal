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

  mount(nodeId, hostElement, fragment, preset, onExit) {
    console.log('[text-editmode] mount', { nodeId, hostElement: hostElement?.tagName, hostRect: hostElement?.getBoundingClientRect?.() });
    // Clean up any previously mounted editor first.
    get().unmount();

    const editor = mountTextEditor({ fragment, preset, hostElement, onExit });
    console.log('[text-editmode] editor created');

    set({ mountedEditor: editor, editingNodeId: nodeId });

    // Focus after mounting so the browser receives keyboard events.
    requestAnimationFrame(() => {
      console.log('[text-editmode] about to call view.focus');
      editor.view.focus();
      console.log('[text-editmode] view.focus called', { activeElement: document.activeElement?.tagName, isPMFocused: document.activeElement === editor.view.dom });
    });
  },

  unmount() {
    const { mountedEditor, editingNodeId } = get();
    console.log('[text-editmode] unmount', { editingNodeId, hasMountedEditor: !!mountedEditor });
    if (!mountedEditor) return;

    mountedEditor.destroy();
    console.log('[text-editmode] editor destroyed');
    set({ mountedEditor: null, editingNodeId: null });
  },
}));
