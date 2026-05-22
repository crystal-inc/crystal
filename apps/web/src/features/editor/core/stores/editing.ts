import { create } from 'zustand';
import type { SceneGraph, WorkspaceDoc } from '@repo/workspace';
import { maybeCleanupNode } from '@repo/engine/operations';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { captureSelectionSnapshot } from '@/features/editor/core/workspace/captureSelection';
import { atomicWithPreSelectionSnapshot } from '@/features/editor/core/workspace/atomicWithPreSelectionSnapshot';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Cleanup context captured at `enterEditing` time — pinned to the page +
 * workspace the editing session belongs to.
 *
 * The deferred cleanup microtask in `exitEditing` originally read both
 * `useSceneStore.getState().graph` and `getCurrentDoc()` at execution time.
 * That fails when `exitEditing` fires as part of a page switch:
 * `usePageChangeExitEditing` and `attachActivePageScene` both listen to
 * `useActivePageStore`. Subscribers fire synchronously in subscription
 * order — `exitEditing` first (queues the cleanup microtask), then
 * `attachSceneGraph(newPageGraph)` swaps the scene store. The microtask
 * then reads the NEW page's graph and `maybeCleanupNode` no-ops because the
 * empty text node lives on the OLD page.
 *
 * Capturing the graph + doc pair when editing starts pins the cleanup to
 * the right page even after the scene store re-points. Per-page
 * `SceneGraph` instances persist for the lifetime of the workspace doc,
 * so the captured reference stays valid.
 *
 * Held in module scope (mirrors `getCurrentDoc()`'s module-level singleton
 * pattern) rather than published on `EditingStoreState` — consumers of the
 * store care about `nodeId` / cursor / selection, not internal cleanup
 * bookkeeping.
 */
let pendingCleanup: { nodeId: string; graph: SceneGraph; doc: WorkspaceDoc } | null = null;

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

interface EditingStoreState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;

  /**
   * User-driven entry into text editing for `nodeId`. Wraps the live
   * Zustand flip in an atomic that writes the same target into the doc's
   * per-client `yEditingSessions` slot — that write is what gives Y.UndoManager
   * a stack item to undo. The stack item's selection sidecar is overridden
   * with the PRE-enter state so cmd+z lands back in "no editing".
   */
  enterEditing: (nodeId: string) => void;
  /**
   * User-driven exit of text editing. Sync flips Zustand (so React unmounts
   * the PM EditorView and its observer detaches BEFORE we touch the Y.Doc
   * fragment), then microtask-queues a combined atomic that clears the
   * editingSession slot AND runs the universal empty-node cleanup.
   * Combined into a single stack item so cmd+z restores the node and the
   * editing-session in one step (matching Figma's "undo delete → back in
   * editing" UX).
   */
  exitEditing: () => void;
  /**
   * Internal exit path for code that does NOT want an undo entry. Used by:
   *   - `usePageChangeExitEditing` — page switch already changes the active
   *     page; undoing a "page-switch exit" would re-enter editing on a
   *     non-active page, which has no sensible UX.
   *   - `selectionPruning` — the externally-driven node removal that
   *     triggered it already owns the undo entry; a separate "Exit editing"
   *     entry stacked on top would just create undo noise.
   *
   * Writes through `setLocalEditingNodeIdSilently` so the Y.Doc slot stays
   * in sync with Zustand (multiplayer remote-user awareness) without
   * producing a tracked Yjs transaction.
   */
  exitEditingSilently: () => void;
  updateCursor: (pos: number, selStart: number | null, selEnd: number | null) => void;
  /**
   * Direct Zustand setter used by the `yEditingSessions` → Zustand bridge.
   * The bridge subscribes to the Y.Map and forwards changes here so undo /
   * redo / remote multiplayer writes flow into the live store without
   * re-entering the atomic-wrapping `enterEditing` / `exitEditing` paths
   * (which would create new stack items and recurse).
   *
   * Prefix `_` marks "internal — not part of the public store contract".
   * Components must use `enterEditing` / `exitEditing` instead.
   */
  _setNodeIdFromYjs: (nodeId: string | null) => void;
}

export const useEditingStore = create<EditingStoreState>((set, get) => ({
  nodeId: null,
  cursorPos: 0,
  selectionStart: null,
  selectionEnd: null,

  enterEditing: (nodeId) => {
    const graph = useSceneStore.getState().graph;
    const doc = getCurrentDoc();
    // Bootstrap / disconnected edge case — no doc means no atomic-tracked
    // edit history available. Fall back to a plain Zustand flip so the
    // canvas can still enter editing; the missing undo coverage is the
    // cost of editing pre-bootstrap.
    if (!doc || !graph) {
      pendingCleanup = null;
      set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null });
      return;
    }

    // Capture BEFORE the sync flip so the snapshot reflects the pre-enter
    // state (selection on the text node, editing.nodeId still null). On
    // undo, the sidecar restores this state — i.e. exits editing.
    const preState = captureSelectionSnapshot();
    pendingCleanup = { nodeId, graph, doc };
    set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null });

    void atomicWithPreSelectionSnapshot(doc, 'Enter editing', preState, () => {
      doc.setLocalEditingNodeId(nodeId);
    }).catch((error) => {
      console.error('[editing] enterEditing atomic failed', error);
    });
  },

  exitEditing: () => {
    const ctx = pendingCleanup;
    pendingCleanup = null;

    const doc = getCurrentDoc();
    // No active editing session OR no doc — just clear local state.
    if (!ctx || !doc) {
      set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });
      return;
    }

    // Capture editing-on-T as the pre-state so cmd+z lands back on T with
    // editing re-entered (Figma-style undo of a delete-empty-text).
    const preState = captureSelectionSnapshot();

    // Sync-flip so the PM EditorView React effect unmounts and the
    // y-prosemirror observer detaches before we mutate the fragment in
    // the microtask atomic below. Without this gap, the observer would
    // briefly see a half-removed fragment.
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });

    queueMicrotask(() => {
      void atomicWithPreSelectionSnapshot(doc, 'Exit editing', preState, () => {
        doc.setLocalEditingNodeId(null);
        maybeCleanupNode(ctx.graph, ctx.nodeId);
      }).catch((error) => {
        console.error('[editing] exitEditing atomic failed', error);
      });
    });
  },

  exitEditingSilently: () => {
    pendingCleanup = null;
    const doc = getCurrentDoc();
    doc?.setLocalEditingNodeIdSilently(null);
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });
  },

  updateCursor: (cursorPos, selectionStart, selectionEnd) =>
    set({ cursorPos, selectionStart, selectionEnd }),

  _setNodeIdFromYjs: (nodeId) => {
    // Short-circuit when state is already consistent — avoids spurious
    // Zustand notifications when our own atomic write reflects back through
    // the Y observer (we already sync-flipped before the atomic).
    if (get().nodeId === nodeId) return;
    if (nodeId === null) {
      set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });
    } else {
      set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null });
    }
  },
}));
