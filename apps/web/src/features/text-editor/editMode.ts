import { create } from 'zustand';
import type * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { mountTextEditor, type MountedEditor } from './EditorMount';
import type { TextPreset } from '@repo/engine/nodes';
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
function isFragmentEmpty(fragment: Y.XmlFragment): boolean {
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
    // Clean up any previously mounted editor first.
    get().unmount();

    const editor = mountTextEditor({ fragment, preset, hostElement, onExit });

    set({ mountedEditor: editor, editingNodeId: nodeId });

    // Focus after mounting so the browser receives keyboard events.
    requestAnimationFrame(() => {
      editor.view.focus();
    });
  },

  unmount() {
    const { mountedEditor, editingNodeId } = get();
    if (!mountedEditor) return;

    const nodeId = editingNodeId;
    const fragment = getFragmentForNode(nodeId);

    mountedEditor.destroy();
    set({ mountedEditor: null, editingNodeId: null });

    // Empty-text guard: remove the node if it has no content.
    if (nodeId && fragment && isFragmentEmpty(fragment)) {
      const doc = getCurrentDoc();
      if (doc) {
        try {
          const graph = requireGraph();
          doc.atomic('Delete empty text', () => {
            graph.removeNode(nodeId);
          }).catch((e) => console.error('Delete empty text failed:', e));
        } catch {
          // graph unavailable — node already removed or doc torn down
        }
      }
    }
  },
}));

/**
 * Read the Y.XmlFragment from the scene graph for the given node id.
 * Returns null when the node or its text component is unavailable.
 */
function getFragmentForNode(nodeId: string | null): Y.XmlFragment | null {
  if (!nodeId) return null;
  try {
    const graph = requireGraph();
    const node = graph.getNode(nodeId);
    return node?.components.text?.doc ?? null;
  } catch {
    return null;
  }
}
