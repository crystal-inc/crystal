import { nodeSceneTarget } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive "Wrap in frame / section / group" behavior — reads from the
 * selection store and delegates to the canonical wrapInContainer op, then sets
 * selection to the new container. The canonical op wraps itself in one labeled workspace action
 * so the resulting mutation lands as a single undo entry. `'group'` is the
 * Cmd+G path (WRAP, not an in-place type conversion).
 */
export async function wrapInContainerFromSelection(
  type: 'frame' | 'section' | 'group' = 'frame',
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const { selection, setSelection, context } = source;
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size === 0) return;

  const result = await wrapInContainer(
    {
      nodeIds: [...selectedIds] as NodeId[],
      type,
    },
    context,
  );
  if (result.ok) {
    setSelection([nodeSceneTarget(result.data!.containerId)]);
  }
}
