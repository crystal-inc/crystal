import { nodeSceneTargets } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { unwrapContainer } from '@/features/editor/core/operations/unwrapContainer';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive Cmd+Backspace behavior — reads from the selection store and
 * delegates to the canonical unwrapContainer op, then sets selection to the
 * promoted children. The canonical op wraps itself in one labeled workspace action so the
 * resulting mutation lands as a single undo entry.
 */
export async function unwrapContainerFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const { selection, setSelection, context } = source;
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size === 0) return;

  const result = await unwrapContainer(
    {
      nodeIds: [...selectedIds] as NodeId[],
    },
    context,
  );
  if (result.ok && result.data!.childIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.childIds));
  }
}
