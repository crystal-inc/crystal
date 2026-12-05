import { presentCanvasView } from '../engine/canvasViewPresentation';
import { createSelectionStore } from '../stores/selection';
import type { SceneTarget } from '@repo/engine/scene';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';
import type { createEditorSpace } from '../editor-space/editorSpace';
import type { CodeModePresentation } from './codeModePresentation';
import { captureSceneSelection } from '../selection/sceneSelection';

/** Borrow the live renderer and its camera, and route focus for the current presentation. */
export function connectCodeModeCanvas(
  owner: CodeModePresentation,
  state: Pick<CanvasViewStatePorts, 'viewport' | 'selection' | 'scene'>,
  space: ReturnType<typeof createEditorSpace>,
  isCurrent: () => boolean,
  endTextEditing: () => void = () => {},
) {
  const signal = new AbortController();
  const viewId = `code-mode-preview:${crypto.randomUUID()}`;
  let unregister: (() => void) | undefined;
  let releaseViewPresentation: (() => void) | undefined;
  let restoreDesignSelection: (() => void) | undefined;
  let mode = 'design';
  const focusPreview = () => {
    if (
      isCurrent() &&
      owner.getMode() === 'code' &&
      !owner.isCanvasEditable() &&
      space.getFocusedViewId() === 'main-canvas'
    )
      space.focus(viewId);
  };
  const stopFocus = space.subscribe(focusPreview);
  const synchronizeSelection = () => {
    if (owner.isCanvasEditable()) {
      if (!releaseViewPresentation) return;
      releaseViewPresentation();
      releaseViewPresentation = undefined;
      space.focus('main-canvas', { awaitRegistration: true });
    } else if (!releaseViewPresentation) {
      endTextEditing();
      state.selection.getState().cancelSelectionInteraction();
      const selection = createSelectionStore(
        () => state.scene.getState().graph,
        () => {},
        state.scene,
      );
      let graph = state.scene.getState().graph;
      let version = state.scene.getState().structuralVersion;
      const stopScene = state.scene.subscribe((next) => {
        if (next.graph !== graph) {
          graph = next.graph;
          selection.getState().clearSelection();
          selection.getState().setHovered(null);
        } else if (next.structuralVersion !== version) {
          const exists = (target: SceneTarget) =>
            graph?.getNode(
              target.kind === 'node' ? target.nodeId : target.instanceId,
            );
          const current = selection.getState();
          current.setSelection(
            [...current.selection.targets.values()].filter(exists),
            'preview',
          );
          if (current.hoveredTarget && !exists(current.hoveredTarget))
            current.setHovered(null);
        }
        version = next.structuralVersion;
      });
      const releasePresentation = presentCanvasView(state.selection, selection);
      releaseViewPresentation = () => {
        stopScene();
        releasePresentation();
      };
      const focused = space.getFocusedViewId();
      if (focused === null || focused === 'main-canvas') space.focus(viewId);
    }
  };
  const synchronize = () => {
    const next = owner.getMode();
    if (!isCurrent()) return;
    if (next === 'design') {
      state.viewport.getState().setPresentationOrigin(0, 0);
    } else {
      const opening = owner.getCanvasViewportRect();
      if (opening.width > 0 && opening.height > 0)
        state.viewport.getState().setPresentationOrigin(opening.x, opening.y);
    }
    if (mode === next) {
      if (next === 'code') synchronizeSelection();
      return;
    }
    mode = next;
    if (next === 'code') {
      const scene = state.scene.getState().graph;
      const designSelection = captureSceneSelection(
        state.selection.getState().selection,
      );
      restoreDesignSelection = () => {
        if (!isCurrent() || state.scene.getState().graph !== scene) return;
        state.selection.getState().restoreSelection({
          targets: designSelection.targets.filter((target) =>
            scene?.getNode(
              target.kind === 'node' ? target.nodeId : target.instanceId,
            ),
          ),
        });
      };
      unregister = space.register({
        descriptor: {
          viewId,
          paneId: 'main',
          resource: { kind: 'canvas-preview', key: viewId },
        },
        signal: signal.signal,
        commands: {},
        release() {},
      });
      synchronizeSelection();
    } else {
      restoreDesignSelection?.();
      restoreDesignSelection = undefined;
      releaseViewPresentation?.();
      releaseViewPresentation = undefined;
      space.focus('main-canvas', { awaitRegistration: true });
      unregister?.();
      unregister = undefined;
    }
  };
  const stopMode = owner.subscribe(synchronize);
  synchronize();
  return () => {
    stopMode();
    stopFocus();
    if (isCurrent()) state.viewport.getState().setPresentationOrigin(0, 0);
    releaseViewPresentation?.();
    restoreDesignSelection?.();
    signal.abort();
    unregister?.();
  };
}

/** Code presents the main renderer even when the saved Design split maximizes another pane. */
export function codeModeCanvasVisibility(
  layout: {
    getSnapshot(): { maximizedPaneId: string | null };
    subscribe(listener: () => void): () => void;
  },
  paneId: string,
  presentation: Pick<
    CodeModePresentation,
    'getMode' | 'isCanvasTucked' | 'subscribe'
  > | null,
) {
  return {
    isVisible: () => {
      if (paneId === 'main' && presentation?.getMode() === 'code')
        return !presentation.isCanvasTucked();
      const maximized = layout.getSnapshot().maximizedPaneId;
      return maximized === null || maximized === paneId;
    },
    subscribe: (listener: () => void) => {
      const stopLayout = layout.subscribe(listener);
      const stopMode = presentation?.subscribe(listener);
      return () => {
        stopLayout();
        stopMode?.();
      };
    },
  };
}
