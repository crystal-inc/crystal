import { presentCanvasView } from '../engine/canvasViewPresentation';
import { createSelectionStore } from '../stores/selection';
import type { SceneTarget } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';
import type { createEditorSpace } from '../editor-space/editorSpace';
import type { CodeModePresentation } from './codeModePresentation';
import { fitPipViewport, resizePreviewViewport } from './codeModeGeometry';
import { retainCanvasSnapshotCamera } from '../workspace/canvasViewSnapshot';
import { captureSceneSelection } from '../selection/sceneSelection';

/** Borrow one live renderer; only its camera, chrome and command focus change with presentation. */
export function connectCodeModeCanvas(
  owner: CodeModePresentation,
  state: Pick<
    CanvasViewStatePorts,
    'viewport' | 'viewportSize' | 'selection' | 'scene'
  >,
  space: ReturnType<typeof createEditorSpace>,
  isCurrent: () => boolean,
  endTextEditing: () => void = () => {},
  cameraMemory?: {
    read():
      | { viewport: ViewportState; size: { width: number; height: number } }
      | undefined;
    write(
      viewport: ViewportState,
      size: { width: number; height: number },
    ): void;
  },
) {
  const signal = new AbortController();
  const viewId = `code-mode-preview:${crypto.randomUUID()}`;
  let unregister: (() => void) | undefined;
  let releaseViewPresentation: (() => void) | undefined;
  let releaseCamera: (() => void) | undefined;
  let restoreDesignSelection: (() => void) | undefined;
  let mode = 'design';
  let saved: ViewportState | null = null;
  let canvasSize: { width: number; height: number } =
    owner.getCanvasViewportRect();
  let visible = state.viewportSize.getState().visible;
  const stopSize = state.viewportSize.subscribe((next) => {
    if (owner.getMode() === 'design') visible = next.visible;
  });
  const rememberCamera = () => {
    if (
      owner.getMode() === 'code' &&
      isCurrent() &&
      canvasSize.width > 0 &&
      canvasSize.height > 0
    ) {
      const { x, y, scale } = state.viewport.getState();
      cameraMemory?.write(
        { x, y, scale },
        { width: canvasSize.width, height: canvasSize.height },
      );
    }
  };
  const stopCamera = cameraMemory
    ? state.viewport.subscribe(rememberCamera)
    : undefined;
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
      if (!restoreDesignSelection) {
        const scene = state.scene.getState().graph;
        const designSelection = captureSceneSelection(
          state.selection.getState().selection,
        );
        restoreDesignSelection = () => {
          if (isCurrent() && state.scene.getState().graph === scene) {
            state.selection.getState().restoreSelection({
              targets: designSelection.targets.filter((target) =>
                scene?.getNode(
                  target.kind === 'node' ? target.nodeId : target.instanceId,
                ),
              ),
            });
          }
        };
      }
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
    const opening = owner.getCanvasViewportRect();
    if (mode === next) {
      if (next === 'code') synchronizeSelection();
      if (
        next === 'code' &&
        opening.width > 0 &&
        opening.height > 0 &&
        (opening.width !== canvasSize.width ||
          opening.height !== canvasSize.height)
      ) {
        const camera = state.viewport.getState();
        // Only a real pane resize changes the rendered camera; PiP motion is compositing.
        const viewport =
          canvasSize.width > 0 && canvasSize.height > 0
            ? resizePreviewViewport(camera, canvasSize, opening)
            : fitPipViewport(camera, visible, opening);
        canvasSize = opening;
        camera.setViewport(viewport);
        rememberCamera();
      }
      return;
    }
    mode = next;
    if (next === 'code') {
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
      releaseCamera = retainCanvasSnapshotCamera(state.viewport);
      const camera = state.viewport.getState();
      saved = { x: camera.x, y: camera.y, scale: camera.scale };
      const remembered = cameraMemory?.read();
      const hasOpening = opening.width > 0 && opening.height > 0;
      const viewport = remembered
        ? hasOpening
          ? resizePreviewViewport(remembered.viewport, remembered.size, opening)
          : remembered.viewport
        : fitPipViewport(saved, visible, opening);
      canvasSize = hasOpening ? opening : (remembered?.size ?? opening);
      camera.setViewport(viewport);
      rememberCamera();
      synchronizeSelection();
    } else if (saved) {
      restoreDesignSelection?.();
      restoreDesignSelection = undefined;
      state.viewport.getState().setViewport(saved);
      saved = null;
      releaseViewPresentation?.();
      releaseViewPresentation = undefined;
      releaseCamera?.();
      releaseCamera = undefined;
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
    stopSize();
    stopCamera?.();
    if (saved && isCurrent()) state.viewport.getState().setViewport(saved);
    releaseViewPresentation?.();
    restoreDesignSelection?.();
    releaseCamera?.();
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
