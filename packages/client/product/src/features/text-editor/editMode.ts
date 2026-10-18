import { create } from 'zustand';
import {
  setActiveTextEditingContext,
  clearActiveTextEditingContext,
  getActiveTextEditingContext,
} from './activeContext';
import {
  mountTextEditor,
  type MountTextEditorOptions,
  type MountedEditor,
} from './EditorMount';
import { captureActiveTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';

interface TextEditModeState {
  mountedEditor: MountedEditor | null;
  /** id of the node currently being edited */
  editingNodeId: string | null;
  /** handle returned by requestAnimationFrame for the pending focus call */
  pendingFocusRaf: number | null;

  mount(options: MountTextEditorOptions): () => void;

  unmount(): void;
}

export const createTextEditMode = (
  captureProperties: () => void = captureActiveTextCreationProperties,
) => {
  let currentMount: symbol | null = null;
  return create<TextEditModeState>((set, get) => ({
    mountedEditor: null,
    editingNodeId: null,
    pendingFocusRaf: null,

    mount(options) {
      // Clean up any previously mounted editor first (also cancels any pending RAF).
      get().unmount();

      const token = Symbol();
      currentMount = token;
      const editor = mountTextEditor(options);
      const focusOwnerAtMount = document.activeElement;
      setActiveTextEditingContext({
        nodeId: options.nodeId,
        view: editor.view,
        fragment: options.fragment,
      });
      // Entering unchanged text through a user action is a valid source.
      // Resumed presentation and history/Yjs mounts only restore context;
      // received styles must not become this user's creation properties.
      if (options.entrySource === 'user' && !editor.resumed) {
        captureProperties();
      }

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
          // A property input or another control may be activated during the two
          // stabilization frames. Focus the editor only while focus ownership
          // is unchanged; never steal it back from a later user action.
          if (document.activeElement === focusOwnerAtMount) {
            editor.view.focus();
          }
          set({ pendingFocusRaf: null });
        });
        set({ pendingFocusRaf: raf2 });
      });

      set({
        mountedEditor: editor,
        editingNodeId: options.nodeId,
        pendingFocusRaf: raf1,
      });
      return () => {
        if (currentMount === token) get().unmount();
      };
    },

    unmount() {
      currentMount = null;
      const { mountedEditor, pendingFocusRaf } = get();
      // Cancel the pending focus RAF before destroying so we never call
      // view.focus() on an already-destroyed editor (React strict-mode scenario).
      if (pendingFocusRaf !== null) cancelAnimationFrame(pendingFocusRaf);
      if (!mountedEditor) {
        set({ pendingFocusRaf: null });
        return;
      }

      if (getActiveTextEditingContext()?.view === mountedEditor.view)
        clearActiveTextEditingContext();
      try {
        mountedEditor.destroy();
      } finally {
        if (get().mountedEditor === mountedEditor)
          set({
            mountedEditor: null,
            editingNodeId: null,
            pendingFocusRaf: null,
          });
      }
    },
  }));
};

export const useTextEditMode = createTextEditMode();
