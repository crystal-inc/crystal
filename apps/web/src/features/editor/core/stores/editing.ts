import { create } from 'zustand';
import type * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Returns true if the Y.XmlFragment corresponds to a PM doc with no
 * non-whitespace text content. Uses the JSON round-trip so we don't rely on
 * Y's own XML serialisation (which includes tag names).
 */
export function isFragmentEmpty(fragment: Y.XmlFragment): boolean {
  try {
    const json = yXmlFragmentToProsemirrorJSON(fragment) as {
      type: string;
      content?: Array<{ type: string; content?: Array<{ type: string; text?: string }> }>;
    };
    const blocks = json.content ?? [];
    for (const block of blocks) {
      const inlines = block.content ?? [];
      for (const inline of inlines) {
        if (inline.type === 'text' && (inline.text ?? '').trim() !== '') {
          return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * If the text node identified by `nodeId` has no content, remove it from the
 * scene graph via a labeled atomic transaction. Safe to call even when the doc
 * or graph is unavailable (no-op in that case).
 */
function maybeDeleteEmptyText(nodeId: string): void {
  const graph = useSceneStore.getState().graph;
  if (!graph) return;
  const node = graph.getNode(nodeId);
  const fragment = node?.components.text?.doc;
  if (!fragment) return;
  if (!isFragmentEmpty(fragment)) return;
  const doc = getCurrentDoc();
  if (!doc) return;
  doc.atomic('Delete empty text', () => {
    graph.removeNode(nodeId);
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
    // Defer the empty-text delete by one microtask so the synchronous
    // `set(...)` above can flush React updates (ActiveTextEditor unmounts
    // → PM EditorView destroys → Y.XmlFragment observer detaches) BEFORE we
    // remove the fragment from the scene graph. Without the defer, the PM
    // observer would briefly see a torn fragment between `removeNode` and
    // the React effect cleanup.
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });
    if (nodeId) {
      queueMicrotask(() => maybeDeleteEmptyText(nodeId));
    }
  },

  updateCursor: (cursorPos, selectionStart, selectionEnd) =>
    set({ cursorPos, selectionStart, selectionEnd }),
}));
