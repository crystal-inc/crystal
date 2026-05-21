import { create } from 'zustand';
import { maybeCleanupNode } from '@repo/engine/operations';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Run the universal cleanup primitive on the node that just exited editing.
 * Wrapped in `doc.atomic` so Cmd+Z restores the removed node. Trigger-site
 * discipline: this runs once, after `set(...)` cleared the editing state and
 * React unmounted the PM EditorView; the PM observer is no longer attached
 * by the time we touch the fragment.
 */
function cleanupExitedNode(nodeId: string): void {
  const graph = useSceneStore.getState().graph;
  if (!graph) return;
  const doc = getCurrentDoc();
  if (!doc) return;
  doc.atomic('Delete empty text', () => {
    maybeCleanupNode(graph, nodeId);
  });
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

interface EditingStoreState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;

  enterEditing: (nodeId: string) => void;
  exitEditing: () => void;
  updateCursor: (pos: number, selStart: number | null, selEnd: number | null) => void;
}

export const useEditingStore = create<EditingStoreState>((set, get) => ({
  nodeId: null,
  cursorPos: 0,
  selectionStart: null,
  selectionEnd: null,

  enterEditing: (nodeId) => {
    set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null });
  },

  exitEditing: () => {
    const { nodeId } = get();
    // Defer cleanup by one microtask so the synchronous `set(...)` below can
    // flush React updates (ActiveTextEditor unmounts → PM EditorView destroys
    // → Y.XmlFragment observer detaches) BEFORE we remove the fragment from
    // the scene graph. Without the defer, the PM observer would briefly see a
    // torn fragment between `removeNode` and the React effect cleanup.
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });
    if (nodeId) {
      queueMicrotask(() => cleanupExitedNode(nodeId));
    }
  },

  updateCursor: (cursorPos, selectionStart, selectionEnd) =>
    set({ cursorPos, selectionStart, selectionEnd }),
}));
