import type { SceneGraph } from '@repo/engine/scene';
import { findScenePage } from '../../engine/scenePage';
import { useSceneStore } from '../../stores/scene';
import { useSelectionStore } from '../../stores/selection';
import { captureSelectionSnapshot } from '../../workspace/captureSelection';
import type { CanvasSession } from '../../workspace/canvasSession';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';

/** Capture the action's document and Page before a workspace mutation can queue. */
export function canvasSceneContext(
  canvas: CanvasSession,
  graph: SceneGraph | null,
): WorkspaceSceneContext | null {
  if (!canvas.binding.isCurrent() || !graph) return null;
  const doc = canvas.document;
  const page = findScenePage(doc, graph);
  if (!page) return null;
  return {
    doc,
    page,
    graph,
    captureSelection: () =>
      captureSelectionSnapshot(canvas.binding.state.selection.getState()),
  };
}

export function readCanvasSelectionOperation(canvas?: CanvasSession) {
  const scene = canvas?.binding.state.scene ?? useSceneStore;
  const graph = scene.getState().graph;
  const context = canvas ? canvasSceneContext(canvas, graph) : undefined;
  if (context === null) return null;
  const selection = (
    canvas?.binding.state.selection ?? useSelectionStore
  ).getState();
  return {
    context,
    graph,
    selection: selection.selection,
    setSelection(targets: Parameters<typeof selection.setSelection>[0]) {
      // Not when the user went to another page meanwhile.
      if (canvas && !canvas.binding.isCurrent()) return;
      if (scene.getState().graph !== graph) return;
      selection.setSelection(targets);
    },
  };
}
