import { nodeSceneTargets } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import {
  eligibleSceneSelectionNodeIds,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { autoLayoutSelectionAction } from '../autoLayoutSelectionAction';
import { applyAutoLayout } from '../applyAutoLayout';
import { removeAutoLayout } from '../removeAutoLayout';

/** Shift+A always adds: an existing Auto Layout gets a new outer frame. */
export async function addAutoLayoutFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const { selection, setSelection, graph, context } = source;
  const selectedIds = sceneSelectionNodeIds(selection);
  if (!graph || !selectedIds) return;
  const nodeIds = [...selectedIds] as NodeId[];
  if (autoLayoutSelectionAction(graph, nodeIds) === null) return;

  const result = await applyAutoLayout(
    {
      nodeIds,
      wrapExistingAutoLayout: true,
    },
    context,
  );
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.frameIds));
  }
}

/** Option+Shift+A removes layout only when the whole selection has it. */
export async function removeAutoLayoutFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const { selection, setSelection, graph, context } = source;
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!graph || !selectedIds) return;
  const nodeIds = [...selectedIds] as NodeId[];
  if (autoLayoutSelectionAction(graph, nodeIds) !== 'remove') return;

  const result = await removeAutoLayout({ nodeIds }, context);
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.frameIds));
  }
}
