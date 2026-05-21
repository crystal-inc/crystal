import { create } from 'zustand';
import type * as Y from 'yjs';
import type { EditorView } from 'prosemirror-view';
import { mountTextEditor, type MountedEditor } from './EditorMount';
import type { TextPreset } from '@repo/engine/nodes';

// ---------------------------------------------------------------------------
// Active editing context — module-level singleton consumed by surfaces that
// route through the live PM EditorView (e.g. the property-panel alignment
// button calling `setTextAlign`). Kept off the Zustand store because the
// EditorView and Y.XmlFragment are non-serializable handles that should never
// drive React re-renders.
// ---------------------------------------------------------------------------

interface ActiveTextEditingContext {
  view: EditorView;
  fragment: Y.XmlFragment;
}

let activeContext: ActiveTextEditingContext | null = null;

/**
 * Returns the live PM view + Y fragment when a text node is being edited, or
 * `null` when not in edit mode. Used by `TextInputs` so the alignment button
 * can share the `setTextAlign` primitive with the keymap.
 */
export function getActiveTextEditingContext(): ActiveTextEditingContext | null {
  return activeContext;
}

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
    // Clean up any previously mounted editor first (also cancels any pending RAF).
    get().unmount();

    const editor = mountTextEditor({ fragment, preset, hostElement, onExit });
    activeContext = { view: editor.view, fragment };

    // Cancel any leftover RAF before scheduling a new one (defensive — unmount
    // above should have cleared it, but guard against re-entrancy).
    const { pendingFocusRaf } = get();
    if (pendingFocusRaf !== null) cancelAnimationFrame(pendingFocusRaf);

    // Defer focus by TWO animation frames so:
    // 1. React commits any pending re-renders triggered by TextAutoResizeSystem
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
      activeContext = null;
      set({ pendingFocusRaf: null });
      return;
    }

    mountedEditor.destroy();
    activeContext = null;
    set({ mountedEditor: null, editingNodeId: null, pendingFocusRaf: null });
  },
}));
