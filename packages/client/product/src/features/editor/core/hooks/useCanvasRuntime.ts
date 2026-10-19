import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { getCurrentLocalScene } from '../engine/currentLocalScene';
import { getCurrentCanvasEngine } from '../engine/currentCanvasEngine';
import { useCallback } from 'react';
import type { CanvasStateProvider } from '@repo/renderer';
import { useOptionalWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { getCurrentDoc } from '../engine/currentDoc';
import { useCanvasPorts } from './useCanvasState';
import { captureSelectionSnapshot } from '../workspace/captureSelection';
import { findScenePage } from '../engine/scenePage';
import { submitWorkspaceAction } from '../workspace/workspaceActions';
import { commitEditIntents } from '../workspace/semanticEdits';
import { createStateProvider } from '../engine/stateProvider';
const legacyState = createStateProvider();
export function useCanvasRuntime() {
  const session = useOptionalCanvasSession();
  const document = useOptionalWorkspaceDoc();
  const ports = useCanvasPorts();
  const state = session?.state ?? legacyState;
  // UI gestures capture one canonical owner before their command enters the admission port.
  // Renderer interaction state keeps its existing direct domain action semantics.
  const capturePropertyEditState =
    useCallback((): CanvasStateProvider | null => {
      const captured = state.captureOperationState
        ? state.captureOperationState()
        : state;
      const doc = session?.document ?? document ?? getCurrentDoc();
      if (!captured || !doc) return null;
      const graph = captured.getGraph();
      const page = findScenePage(doc, graph);
      if (!page) return null;
      const selection = captureSelectionSnapshot(ports.selection.getState());
      const sceneSelection = captured.getSelection();
      return {
        ...captured,
        getGraph: () => graph,
        getActivePageId: () => page.id,
        getSelection: () => sceneSelection,
        commit: async (label, action) => {
          await submitWorkspaceAction(
            doc,
            label,
            (mutation) => action(mutation.scene(page.id), mutation),
            () => selection,
          );
        },
        commitEditIntents: (label, intents) =>
          commitEditIntents(label, intents, graph, doc, () => selection, true),
      };
    }, [state, session, document, ports]);
  return {
    session,
    state,
    capturePropertyEditState,
    getLocalScene: session ? session.getLocalScene : getCurrentLocalScene,
    getEngine: session ? session.getEngine : getCurrentCanvasEngine,
  };
}
