import { create } from 'zustand';
import type { SceneGraph, WorkspaceDoc } from '@repo/workspace';
import { maybeCleanupNode } from '@repo/engine/operations';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';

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

/**
 * Run the universal cleanup primitive on the node that just exited editing.
 * Wrapped in `doc.atomic` so Cmd+Z restores the removed node. Trigger-site
 * discipline: this runs once, after `set(...)` cleared the editing state and
 * React unmounted the PM EditorView; the PM observer is no longer attached
 * by the time we touch the fragment.
 */
function cleanupExitedNode(ctx: { nodeId: string; graph: SceneGraph; doc: WorkspaceDoc }): void {
  // doc.atomic returns a Promise; without .catch a failed cleanup surfaces
  // as an unhandled rejection (silent in some runtimes, fatal in others).
  // Cleanup failure is recoverable — the empty node stays in the graph, no
  // worse than no-op — so we log and move on rather than block exit-editing.
  void ctx.doc
    .atomic('Delete empty text', () => {
      maybeCleanupNode(ctx.graph, ctx.nodeId);
    })
    .catch((error) => {
      console.error('Failed to clean up exited editing node.', error);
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

export const useEditingStore = create<EditingStoreState>((set) => ({
  nodeId: null,
  cursorPos: 0,
  selectionStart: null,
  selectionEnd: null,

  enterEditing: (nodeId) => {
    // Capture the page graph + workspace doc the editing session belongs to.
    // If either is missing (rare — bootstrap window) skip — there's nothing
    // to clean up against either way.
    const graph = useSceneStore.getState().graph;
    const doc = getCurrentDoc();
    pendingCleanup = graph && doc ? { nodeId, graph, doc } : null;
    set({ nodeId, cursorPos: 0, selectionStart: null, selectionEnd: null });
  },

  exitEditing: () => {
    // Defer cleanup by one microtask so the synchronous `set(...)` below can
    // flush React updates (ActiveTextEditor unmounts → PM EditorView destroys
    // → Y.XmlFragment observer detaches) BEFORE we remove the fragment from
    // the scene graph. Without the defer, the PM observer would briefly see a
    // torn fragment between `removeNode` and the React effect cleanup.
    //
    // TODO(last-used-text-style): this is the capture site for the
    // "next new text inherits the last edited text's style" feature.
    // Before the cleanup microtask fires, snapshot the exiting node's
    // `components.text` + first paragraph attrs + first inline-run marks
    // into a `TextPreset` and stash it in a session store. The text-tool
    // creation path then reads that snapshot ahead of DEFAULT_TEXT_PRESET.
    // See the matching TODO on DEFAULT_TEXT_PRESET in
    // `packages/engine/src/nodes/presets.ts` for the consumer side.
    const ctx = pendingCleanup;
    pendingCleanup = null;
    set({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null });
    if (ctx) {
      queueMicrotask(() => cleanupExitedNode(ctx));
    }
  },

  updateCursor: (cursorPos, selectionStart, selectionEnd) =>
    set({ cursorPos, selectionStart, selectionEnd }),
}));
