import { create } from 'zustand';
import type { XmlFragment } from 'yjs';
import {
  TextEditingSession,
  type TextEditingOwner,
} from '@/features/text-editor/TextEditingSession';
import type { SceneGraph, WorkspaceDoc } from '@repo/workspace';
import { maybeCleanupNode, shouldCleanupNode } from '@repo/engine/operations';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { captureSelectionSnapshot } from '@/features/editor/core/workspace/captureSelection';
import { atomicWithPreSelectionSnapshot } from '@/features/editor/core/workspace/atomicWithPreSelectionSnapshot';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import type { TextCreationProperties } from '@repo/engine/nodes';
import type { TextEditingEntrySelection } from '@repo/renderer';
import { captureActiveTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';

/** Reset fields used by the live PM session: cursor + selection range. */
const CLEAR_CURSOR = { cursorPos: 0, selectionStart: null, selectionEnd: null };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Cleanup context captured when an editing session starts: pinned to the
 * page + workspace the session belongs to, so the deferred cleanup
 * microtask in `exitEditing` writes to the right graph even if the scene
 * store re-points in the meantime.
 *
 * Two entry points populate it: the user-facing `enterEditing` action and
 * the `_setNodeIdFromYjs` bridge (when undo restores an editing session
 * without going through `enterEditing`). Both pin the live graph + doc
 * pair at capture time.
 *
 * History: the original motivation was a page-switch race;
 * `usePageChangeExitEditing` used to call `exitEditing`, which fires
 * synchronously in the active-page subscriber chain BEFORE
 * `attachSceneGraph(newPageGraph)` swaps the scene store. The cleanup
 * microtask would then read the NEW page's graph and no-op on the OLD
 * page's empty text node. That specific path now goes through
 * `exitEditingSilently` (no microtask, no cleanup), so the page-switch
 * race itself no longer triggers, but the pin remains as defence against
 * future subscribers that might re-introduce the same shape.
 *
 * Held by each store instance rather than published on
 * `EditingStoreState`: consumers of the store
 * care about `nodeId` / cursor / selection, not internal cleanup
 * bookkeeping.
 */

interface PendingTextCreationProperties {
  readonly nodeId: string;
  readonly value: TextCreationProperties;
}

interface PendingTextEntrySelection {
  readonly nodeId: string;
  readonly value: TextEditingEntrySelection;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

interface EditingStoreState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;

  /**
   * Current exit ownership for the active editing session.
   * `'user'` means the session was entered by the user (text tool,
   * double-click) or a passively restored session was claimed by its first
   * genuine local edit; tool changes use the normal tracked exit.
   * `'yjs'` means a Yjs observer restored an editing shell (undo/redo or a
   * future remote peer) that remains passive until a local edit; untouched
   * shells are cleared silently. `mountTextEditor` also samples the initial
   * value to decide whether to dispatch `AllSelection` or preserve the
   * Yjs-restored selection/caret.
   *
   * `null` when not editing.
   */
  lastEntrySource: 'user' | 'yjs' | null;
  pendingTextCreationProperties: PendingTextCreationProperties | null;
  pendingTextEntrySelection: PendingTextEntrySelection | null;

  /**
   * User-driven entry into text editing for `nodeId`. Sync-flips Zustand
   * (React mounts the PM EditorView) and fires an atomic that sets the
   * same target as the doc's local editing session: recorded as a local
   * history effect, which is what gives the action its undo entry. The
   * selection sidecar's default POST-write snapshot is fine here because
   * the callers (SelectionHandler / CreationHandler / shortcuts) always
   * `select([nodeId])` BEFORE entering editing, so pre and post
   * `selectedIds` are identical.
   */
  enterEditing: (
    nodeId: string,
    initialTextCreationProperties?: TextCreationProperties,
    entrySelection?: TextEditingEntrySelection,
  ) => void;
  consumeTextCreationProperties: (
    nodeId: string,
  ) => TextCreationProperties | undefined;
  consumeTextEntrySelection: (
    nodeId: string,
  ) => TextEditingEntrySelection | undefined;
  /**
   * User-driven exit of text editing. Sync flips Zustand (so React unmounts
   * the PM EditorView and its observer detaches BEFORE we touch the Y.Doc
   * fragment), then microtask-queues the document's side. An emptied text is
   * removed together with the editing session in one atomic, so cmd+z restores
   * both in one step (matching the "undo delete → back in editing"
   * convention); words an undo took from it stay in redo. Any other text is
   * only left: that is no undo step, it ends the last one made in the session
   * (`WorkspaceDoc.leaveLocalEditing`).
   */
  /** Current noncanonical editing intent outlives a physical PM overlay. */
  getTextEditingSession: (
    nodeId: string,
    fragment: XmlFragment,
    owner?: TextEditingOwner,
  ) => TextEditingSession | null;
  exitEditing: () => void;
  /**
   * Internal exit path for code that does NOT want an undo entry. Used by:
   *   - `usePageChangeExitEditing`: page switch already changes the active
   *     page; undoing a "page-switch exit" would re-enter editing on a
   *     non-active page, which has no sensible UX.
   *   - `selectionPruning`: the externally-driven node removal that
   *     triggered it already owns the undo entry; a separate "Exit editing"
   *     entry stacked on top would just create undo noise.
   *
   * Writes through `setLocalEditingNodeIdSilently` so the doc's editing
   * session stays in sync with Zustand without producing a history entry.
   */
  exitEditingSilently: () => void;
  updateCursor: (
    pos: number,
    selStart: number | null,
    selEnd: number | null,
  ) => void;
  /** Promote a passive Yjs-restored session after a genuine local edit. */
  claimEditingOwnership: (nodeId: string) => void;
  /**
   * Direct Zustand setter used by the doc editing-session → Zustand bridge.
   * The bridge subscribes to the session and forwards changes here so undo /
   * redo flow into the live store without
   * re-entering the atomic-wrapping `enterEditing` / `exitEditing` paths
   * (which would create new stack items and recurse).
   *
   * Prefix `_` marks "internal: not part of the public store contract".
   * Components must use `enterEditing` / `exitEditing` instead.
   */
  _setNodeIdFromYjs: (nodeId: string | null) => void;
}

export function createEditingStore(
  context: {
    getGraph(): SceneGraph | null;
    getDocument(): WorkspaceDoc | null;
    captureProperties(): void;
    captureSelection(): ReturnType<typeof captureSelectionSnapshot>;
  } = {
    getGraph: () => useSceneStore.getState().graph,
    getDocument: getCurrentDoc,
    captureProperties: captureActiveTextCreationProperties,
    captureSelection: captureSelectionSnapshot,
  },
) {
  let entryGeneration = 0;
  let editingSession: {
    nodeId: string;
    generation: number;
    graph: SceneGraph | null;
    doc: WorkspaceDoc | null;
    fragment: XmlFragment;
    owner: TextEditingOwner | undefined;
    session: TextEditingSession;
    releaseLifetime: () => void;
  } | null = null;
  const retireEditingSession = () => {
    const retired = editingSession;
    editingSession = null;
    try {
      retired?.releaseLifetime();
    } finally {
      retired?.session.retire();
    }
  };
  let pendingCleanup: {
    nodeId: string;
    generation: number;
    graph: SceneGraph;
    doc: WorkspaceDoc;
  } | null = null;
  return create<EditingStoreState>((set, get) => ({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
    lastEntrySource: null,
    pendingTextCreationProperties: null,
    pendingTextEntrySelection: null,

    enterEditing: (nodeId, initialTextCreationProperties, entrySelection) => {
      const graph = context.getGraph();
      const doc = context.getDocument();
      retireEditingSession();
      const generation = ++entryGeneration;
      const pendingTextCreationProperties = initialTextCreationProperties
        ? { nodeId, value: initialTextCreationProperties }
        : null;
      const pendingTextEntrySelection = entrySelection
        ? { nodeId, value: entrySelection }
        : null;
      // Bootstrap / disconnected edge case: no doc means no atomic-tracked
      // edit history available. Fall back to a plain Zustand flip so the
      // canvas can still enter editing; the missing undo coverage is the
      // cost of editing pre-bootstrap.
      if (!doc || !graph) {
        pendingCleanup = null;
        set({
          nodeId,
          lastEntrySource: 'user',
          pendingTextCreationProperties,
          pendingTextEntrySelection,
          ...CLEAR_CURSOR,
        });
        return;
      }

      pendingCleanup = { nodeId, graph, doc, generation };
      set({
        nodeId,
        lastEntrySource: 'user',
        pendingTextCreationProperties,
        pendingTextEntrySelection,
        ...CLEAR_CURSOR,
      });

      // Plain workspace action: the global selection sidecar's POST-write
      // snapshot is correct here (see contract above). No pre-state override
      // needed.
      //
      // Known race (rare, observable but not incorrect): if `exitEditing`
      // fires SYNCHRONOUSLY after this enter, within the same JS task,
      // the exit's Zustand flip lands while this enter's action is still
      // queued behind the runner. Order ends up: enter Zustand sync (N) →
      // exit Zustand sync (null) → enter action resolves (yjs N) → bridge
      // sets Zustand N → PM briefly remounts → exit action resolves (yjs
      // null) → bridge sets Zustand null → PM unmounts. A one-frame
      // mount/unmount cycle. Practically requires a sub-100ms enter-exit
      // dance: humans don't usually trigger this, but synthetic test
      // sequences can.
      runWorkspaceAction(doc, 'Enter editing', () => {
        doc.setLocalEditingNodeId(nodeId);
      }).catch((error: unknown) => {
        console.error('[editing] enterEditing atomic failed', error);
      });
    },

    consumeTextCreationProperties: (nodeId) => {
      const pending = get().pendingTextCreationProperties;
      if (!pending || pending.nodeId !== nodeId) return undefined;
      set({ pendingTextCreationProperties: null });
      return pending.value;
    },

    consumeTextEntrySelection: (nodeId) => {
      const pending = get().pendingTextEntrySelection;
      if (!pending || pending.nodeId !== nodeId) return undefined;
      set({ pendingTextEntrySelection: null });
      return pending.value;
    },

    getTextEditingSession: (nodeId, fragment, owner) => {
      // A late callback from a retired canvas cannot replace the current owner.
      if (owner && (owner.signal.aborted || !owner.isCurrent())) {
        return null;
      }
      const graph = context.getGraph();
      const doc = context.getDocument();
      if (
        get().nodeId !== nodeId ||
        doc?.ydoc.isDestroyed ||
        graph?.textBodyFragment(nodeId) !== fragment
      ) {
        return null;
      }
      if (
        editingSession?.nodeId === nodeId &&
        editingSession.generation === entryGeneration &&
        editingSession.graph === graph &&
        editingSession.doc === doc &&
        editingSession.fragment === fragment &&
        editingSession.owner === owner
      )
        return editingSession.session;
      retireEditingSession();
      const generation = entryGeneration;
      const session = new TextEditingSession(
        fragment,
        () =>
          get().nodeId === nodeId &&
          entryGeneration === generation &&
          (!owner || (!owner.signal.aborted && owner.isCurrent())) &&
          context.getDocument() === doc &&
          context.getGraph() === graph &&
          graph?.textBodyFragment(nodeId) === fragment,
      );
      // Physical overlay release deliberately preserves local intent. The
      // canvas owner and canonical document are its terminal lifetime instead.
      const retire = () => {
        if (editingSession?.session === session) retireEditingSession();
      };
      editingSession = {
        nodeId,
        generation,
        graph,
        doc,
        fragment,
        owner,
        session,
        releaseLifetime: () => {
          owner?.signal.removeEventListener('abort', retire);
          doc?.ydoc.off('destroy', retire);
        },
      };
      owner?.signal.addEventListener('abort', retire, { once: true });
      doc?.ydoc.on('destroy', retire);
      // Source reads above may synchronously retire the owner before listeners
      // are attached; never retain a session whose terminal event already ran.
      if (owner?.signal.aborted || doc?.ydoc.isDestroyed) retire();
      return editingSession?.session === session ? session : null;
    },

    exitEditing: () => {
      // Sample while the PM view, cursor/range, and original page graph are
      // still available. Exit is only a lifecycle boundary; resolution remains
      // owned by the same central capture service as every live edit.
      context.captureProperties();
      retireEditingSession();
      const ctx = pendingCleanup;
      pendingCleanup = null;

      const doc = context.getDocument();
      // No active editing session OR no doc: just clear local state.
      if (!ctx || !doc) {
        set({
          nodeId: null,
          lastEntrySource: null,
          pendingTextCreationProperties: null,
          pendingTextEntrySelection: null,
          ...CLEAR_CURSOR,
        });
        return;
      }

      // Capture editing-on-T as the pre-state: the caller (SelectionHandler)
      // typically updates selection AFTER calling exitEditing (clicking
      // outside changes `selectedIds`). Without the override, undo would
      // restore the post-click selection, not the editing-target. With it,
      // cmd+z lands selection back on T (the conventional undo behaviour
      // for delete-empty-text).
      const preState = context.captureSelection();

      // Sync-flip so the PM EditorView React effect unmounts and the
      // y-prosemirror observer detaches before we mutate the fragment in
      // the microtask atomic below. Without this gap, the observer would
      // briefly see a half-removed fragment.
      set({
        nodeId: null,
        lastEntrySource: null,
        pendingTextCreationProperties: null,
        pendingTextEntrySelection: null,
        ...CLEAR_CURSOR,
      });

      // A later session may already own the canonical editing slot.
      // Retiring this view must never clear or delete its replacement.
      const replaced = () =>
        entryGeneration !== ctx.generation && get().nodeId === ctx.nodeId;
      const failed = (error: unknown) =>
        console.error('[editing] exitEditing failed', error);
      const removeEmptied = () =>
        atomicWithPreSelectionSnapshot(doc, 'Exit editing', preState, () => {
          // The text can be empty because its words were undone: redo keeps
          // them, and brings the text back with them.
          doc.undo.keepRedo();
          if (replaced()) return;
          if (doc.getLocalEditingNodeId() === ctx.nodeId)
            doc.setLocalEditingNodeId(null);
          maybeCleanupNode(ctx.graph, ctx.nodeId);
        });
      // Asked in its turn: an undo that waits for a running action may still
      // take the words, and only then is it known what leaving does.
      const leaves = () => {
        if (replaced()) return false;
        const node = ctx.graph.getNode(ctx.nodeId);
        if (!node || !shouldCleanupNode(node)) return true;
        removeEmptied().catch(failed);
        return false;
      };
      queueMicrotask(() => {
        doc.leaveLocalEditing(ctx.nodeId, leaves).catch(failed);
      });
    },

    exitEditingSilently: () => {
      // A Yjs entry is a passively restored editing shell (for example,
      // undoing a prior user exit), not a new user choice. Live local edits
      // already flow through the central capture service, so only a user-owned
      // session needs the lifecycle-boundary safety capture.
      if (get().lastEntrySource === 'user') {
        context.captureProperties();
      }
      retireEditingSession();
      const nodeId = get().nodeId;
      pendingCleanup = null;
      const doc = context.getDocument();
      if (nodeId && doc?.getLocalEditingNodeId() === nodeId)
        doc.setLocalEditingNodeIdSilently(null);
      set({
        nodeId: null,
        lastEntrySource: null,
        pendingTextCreationProperties: null,
        pendingTextEntrySelection: null,
        ...CLEAR_CURSOR,
      });
    },

    updateCursor: (cursorPos, selectionStart, selectionEnd) =>
      set({
        cursorPos,
        selectionStart,
        selectionEnd,
      }),

    claimEditingOwnership: (nodeId) => {
      const state = get();
      if (state.nodeId !== nodeId || state.lastEntrySource !== 'yjs') return;
      set({ lastEntrySource: 'user' });
    },

    _setNodeIdFromYjs: (nodeId) => {
      // Short-circuit when state is already consistent: avoids spurious
      // Zustand notifications when our own atomic write reflects back through
      // the Y observer (we already sync-flipped before the atomic).
      if (get().nodeId === nodeId) return;
      retireEditingSession();
      // Keep `pendingCleanup` in sync with the doc's editing session.
      // Without this, an undo that re-restores editing (Cmd+Z reverts "Exit
      // editing" → the session goes back to N) would leave `pendingCleanup`
      // null, and the next `exitEditing` would hit the early-return and skip
      // the cleanup atomic entirely, leaving the session stale at N forever.
      if (nodeId === null) {
        pendingCleanup = null;
        set({
          nodeId: null,
          lastEntrySource: null,
          pendingTextCreationProperties: null,
          pendingTextEntrySelection: null,
          ...CLEAR_CURSOR,
        });
      } else {
        const graph = context.getGraph();
        const doc = context.getDocument();
        pendingCleanup =
          graph && doc
            ? { nodeId, graph, doc, generation: entryGeneration }
            : null;
        set({
          nodeId,
          lastEntrySource: 'yjs',
          pendingTextCreationProperties: null,
          pendingTextEntrySelection: null,
          ...CLEAR_CURSOR,
        });
      }
    },
  }));
}

export const useEditingStore = createEditingStore();
