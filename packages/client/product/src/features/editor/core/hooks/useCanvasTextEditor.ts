import { isWorkspaceEditable } from '../workspace/workspaceEditAuthority';
import { getCurrentPresence } from '../engine/presenceProvider';
import { getCurrentDoc } from '../engine/currentDoc';
import { withCanvasHistoryOwner } from '../workspace/useUndo';
import { captureActiveTextCreationProperties } from '../text-creation-properties/captureCurrentTextCreationProperties';
import { useState, useSyncExternalStore } from 'react';
import type { XmlFragment } from 'yjs';
import { useStore } from 'zustand';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { mainCanvasViewState } from '../engine/canvasStateBinding';
import {
  createTextEditMode,
  useTextEditMode,
} from '@/features/text-editor/editMode';

function useTextEditingOwner() {
  const session = useOptionalCanvasSession();
  return { session, ports: session?.binding.state ?? mainCanvasViewState };
}

/** One editing node belongs to the current session; standalone callers retain Main. */
export function useCanvasEditingNodeId() {
  const { ports } = useTextEditingOwner();
  return useStore(ports.editing, (state) => state.nodeId);
}

/** Per-node scene subscription stays behind the same session ownership boundary. */
export function useCanvasTextNode(nodeId: string) {
  const { ports } = useTextEditingOwner();
  const graph = useStore(ports.scene, (state) => state.graph);
  return useSyncExternalStore(
    (listener) => graph?.subscribeNode(nodeId, listener) ?? (() => {}),
    () => graph?.getNode(nodeId),
  );
}

/** Semantic editing actions read their owned state at invocation, never a UI store handle. */
export function useCanvasTextEditingActions() {
  const { session, ports } = useTextEditingOwner();
  return {
    document: session?.document ?? getCurrentDoc(),
    presence: session?.presence ?? getCurrentPresence(),
    history() {
      const doc = session?.document ?? getCurrentDoc();
      const capture =
        session?.captureTextProperties ?? captureActiveTextCreationProperties;
      const runHistory = (action: () => Promise<void>) => {
        if (
          !isWorkspaceEditable(doc) ||
          (session && !session.binding.isCurrent())
        )
          return;
        // Enqueue immediately, preserving PM's ordering with a later text exit.
        // undoAsync/redoAsync settle the canonical document queue; the captured
        // binding retains selection ownership even after another canvas clicks.
        const operation = session
          ? withCanvasHistoryOwner(session.binding, action)
          : action();
        void operation
          .then(() => {
            if (
              !session ||
              (session.binding.isCurrent() &&
                (session.state.acceptsCommands?.() ?? true))
            )
              capture();
          })
          .catch((error: unknown) =>
            console.error('[text editor] history settlement failed', error),
          );
      };
      return {
        undoManager: doc?.undo.manager ?? null,
        onUndo: () =>
          runHistory(() => doc?.undo.undoAsync() ?? Promise.resolve()),
        onRedo: () =>
          runHistory(() => doc?.undo.redoAsync() ?? Promise.resolve()),
      };
    },
    getGraph: () => ports.scene.getState().graph,
    exitEditing: () => ports.editing.getState().exitEditing(),
    consumeTextCreationProperties: (nodeId: string) =>
      ports.editing.getState().consumeTextCreationProperties(nodeId),
    consumeTextEntrySelection: (nodeId: string) =>
      ports.editing.getState().consumeTextEntrySelection(nodeId),
    getTextEditingSession: (nodeId: string, fragment: XmlFragment) =>
      ports.editing
        .getState()
        .getTextEditingSession(nodeId, fragment, session?.binding),
    getEntrySource(): 'yjs' | 'user' {
      return ports.editing.getState().lastEntrySource === 'yjs'
        ? 'yjs'
        : 'user';
    },
    canvasEditing() {
      const { updateCursor, claimEditingOwnership } = ports.editing.getState();
      return { updateCursor, claimEditingOwnership };
    },
  };
}

/** PM presentation consumes a snapshot plus commands; modes and stores remain domain-owned. */
export function useCanvasTextEditorState() {
  const actions = useCanvasTextEditingActions();
  const { session, ports } = useTextEditingOwner();
  const x = useStore(ports.viewport, (state) => state.x);
  const y = useStore(ports.viewport, (state) => state.y);
  const scale = useStore(ports.viewport, (state) => state.scale);
  const originX = useStore(ports.viewportSize, (state) => state.originX);
  const originY = useStore(ports.viewportSize, (state) => state.originY);
  const [mode] = useState(() =>
    session?.main === false
      ? createTextEditMode(session.captureTextProperties)
      : useTextEditMode,
  );
  const { mount, unmount } = useStore(mode);
  return {
    hasSession: session !== null,
    viewport: { x, y, scale },
    origin: { x: originX, y: originY },
    actions: {
      ...actions,
      mount,
      unmount,
      canvasContext: () =>
        session
          ? {
              getEffectiveNode: session.getEffectiveNode,
              subscribeNode: session.subscribeEffectiveNode,
              getLayoutSnapshot: session.getTextLayoutSnapshot,
              editing: actions.canvasEditing(),
              captureProperties: session.captureTextProperties,
            }
          : undefined,
    },
  };
}
