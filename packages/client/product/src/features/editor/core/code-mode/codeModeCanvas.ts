import { presentCanvasView } from '../engine/canvasViewPresentation';
import { createSelectionStore } from '../stores/selection';
import type { SceneTarget } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';
import type { createEditorSpace } from '../editor-space/editorSpace';
import type { CodeModePresentation } from './codeModePresentation';
import { fitPipViewport, resizePreviewViewport } from './codeModeGeometry';
import { retainCanvasSnapshotCamera } from '../workspace/canvasViewSnapshot';

/** Borrow one live renderer; only its camera, chrome and command focus change with presentation. */
export function connectCodeModeCanvas(
  owner: CodeModePresentation,
  state: Pick<
    CanvasViewStatePorts,
    'viewport' | 'viewportSize' | 'selection' | 'scene'
  >,
  space: ReturnType<typeof createEditorSpace>,
  isCurrent: () => boolean,
) {
  const signal = new AbortController();
  const viewId = `code-mode-preview:${crypto.randomUUID()}`;
  let unregister: (() => void) | undefined;
  let releaseViewPresentation: (() => void) | undefined;
  let releaseCamera: (() => void) | undefined;
  let mode = 'design';
  let mainScreen = owner.getMainScreen();
  let saved: ViewportState | null = null;
  let canvasSize = owner.getCanvasViewportRect();
  let visible = state.viewportSize.getState().visible;
  const stopSize = state.viewportSize.subscribe((next) => {
    if (owner.getMode() === 'design') visible = next.visible;
  });
  const focusPreview = () => {
    if (
      isCurrent() &&
      owner.getMode() === 'code' &&
      space.getFocusedViewId() === 'main-canvas'
    )
      space.focus(viewId);
  };
  const stopFocus = space.subscribe(focusPreview);
  const synchronize = () => {
    const next = owner.getMode();
    if (!isCurrent()) return;
    const opening = owner.getCanvasViewportRect();
    const screen = owner.getMainScreen();
    if (next === 'code' && mainScreen !== screen && screen === 'canvas')
      space.focus(viewId);
    mainScreen = screen;
    if (mode === next) {
      if (
        next === 'code' &&
        canvasSize.width > 0 &&
        canvasSize.height > 0 &&
        opening.width > 0 &&
        opening.height > 0 &&
        (opening.width !== canvasSize.width ||
          opening.height !== canvasSize.height)
      ) {
        const camera = state.viewport.getState();
        // Only a real pane resize changes the rendered camera; PiP motion is compositing.
        camera.setViewport(resizePreviewViewport(camera, canvasSize, opening));
        canvasSize = opening;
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
      releaseCamera = retainCanvasSnapshotCamera(state.viewport);
      const camera = state.viewport.getState();
      saved = { x: camera.x, y: camera.y, scale: camera.scale };
      state.viewport
        .getState()
        .setViewport(fitPipViewport(saved, visible, opening));
      canvasSize = opening;
      space.focus(viewId);
    } else if (saved) {
      state.viewport.getState().setViewport(saved);
      saved = null;
      releaseViewPresentation?.();
      releaseViewPresentation = undefined;
      releaseCamera?.();
      releaseCamera = undefined;
      space.focus('main-canvas');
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
    if (saved && isCurrent()) state.viewport.getState().setViewport(saved);
    releaseViewPresentation?.();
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
