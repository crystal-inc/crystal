import { nodeSceneTarget } from '@repo/engine/scene';
import {
  focusAnchorIds,
  resolveFocusFrame,
} from '@/features/focus-mode/core/resolveFocusFrame';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';
import { mainCanvasViewState } from '../../engine/canvasStateBinding';
import type { CanvasSession } from '../../workspace/canvasSession';

/**
 * Open the selection in Focus mode: enter Focus on the one top-level frame that
 * is or contains the whole selection, and select that frame. The camera stays
 * where it is — nothing visibly moves on entry.
 *
 * Returns whether Focus was entered; a selection with no single top-level frame
 * (empty, two roots, a slice) changes nothing.
 */
export function openSelectionInFocus(canvas?: CanvasSession): boolean {
  if (canvas && !canvas.binding.isCurrent()) return false;
  const ports = canvas?.binding.state ?? mainCanvasViewState;
  const graph = ports.scene.getState().graph;
  if (!graph) return false;
  const frameId = resolveFocusFrame(
    focusAnchorIds(ports.selection.getState().selection.targets.values()),
    graph,
  );
  if (frameId === null) return false;
  (canvas?.focusMode ?? useFocusModeStore).getState().enter(frameId);
  ports.selection.getState().setSelection([nodeSceneTarget(frameId)]);
  return true;
}
