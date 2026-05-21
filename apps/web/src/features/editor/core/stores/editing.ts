import { create } from 'zustand';
import type * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { requireGraph } from '@/features/editor/core/stores/scene';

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
  console.log('[text-editingstore] maybeDeleteEmptyText START', { nodeId });
  try {
    const graph = requireGraph();
    console.log('[text-editingstore] step: graph OK');
    const node = graph.getNode(nodeId);
    console.log('[text-editingstore] step: node lookup', { found: !!node, type: node?.type });
    const fragment = node?.components.text?.doc;
    console.log('[text-editingstore] step: fragment lookup', { hasFragment: !!fragment });
    if (!fragment) {
      console.log('[text-editingstore] BAIL: no fragment');
      return;
    }
    let empty: boolean;
    try {
      empty = isFragmentEmpty(fragment);
    } catch (e) {
      console.log('[text-editingstore] BAIL: isFragmentEmpty THREW', e);
      return;
    }
    console.log('[text-editingstore] step: isFragmentEmpty', { empty });
    if (!empty) {
      try {
        const json = yXmlFragmentToProsemirrorJSON(fragment);
        console.log('[text-editingstore] BAIL: fragment NOT empty — content:', JSON.stringify(json));
      } catch (e) {
        console.log('[text-editingstore] BAIL: fragment NOT empty — dump failed:', e);
      }
      return;
    }
    const doc = getCurrentDoc();
    console.log('[text-editingstore] step: doc lookup', { hasDoc: !!doc });
    if (!doc) {
      console.log('[text-editingstore] BAIL: no current doc');
      return;
    }
    console.log('[text-editingstore] isEmpty=true — attempting atomic delete', { nodeId });
    doc.atomic('Delete empty text', () => {
      graph.removeNode(nodeId);
    })
      .then(() => console.log('[text-editingstore] atomic delete resolved'))
      .catch((e) => console.error('[text-editingstore] atomic delete REJECTED:', e));
  } catch (e) {
    console.log('[text-editingstore] maybeDeleteEmptyText CAUGHT TOP-LEVEL:', e);
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

interface EditingStoreState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  cursorVisible: boolean;

  enterEditing: (nodeId: string) => void;
  exitEditing: () => void;
  updateCursor: (pos: number, selStart: number | null, selEnd: number | null) => void;
  setCursorVisible: (visible: boolean) => void;
}

export const useEditingStore = create<EditingStoreState>((set, get) => ({
  nodeId: null,
  cursorPos: 0,
  selectionStart: null,
  selectionEnd: null,
  cursorVisible: true,

  enterEditing: (nodeId) => {
    console.log('[text-editingstore] enterEditing', { nodeId });
    set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null, cursorVisible: true });
  },

  exitEditing: () => {
    console.log('[text-editingstore] exitEditing fired', {
      stack: new Error().stack?.split('\n').slice(2, 10).join(' ← '),
    });
    const { nodeId } = get();
    if (nodeId) {
      maybeDeleteEmptyText(nodeId);
    }
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null, cursorVisible: true });
  },

  updateCursor: (cursorPos, selectionStart, selectionEnd) =>
    set({ cursorPos, selectionStart, selectionEnd, cursorVisible: true }),

  setCursorVisible: (cursorVisible) => set({ cursorVisible }),
}));
