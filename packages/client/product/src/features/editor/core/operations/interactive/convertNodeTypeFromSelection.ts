import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { convertNodeType } from '@/features/editor/core/operations/convertNodeType';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive "Convert" behavior — reads from the selection store, converts
 * every selected node to `targetType`. Caller (canvas context menu) gates
 * eligibility per-node via the engine's `canConvertNodeType` upstream.
 *
 * Used by both "Convert to frame" and "Convert to section" menu items —
 * each passes its own target type. The canonical op wraps itself in one labeled workspace action
 * so the resulting mutation lands as a single undo entry.
 */
export async function convertNodeTypeFromSelection(
  targetType: BaseNode['type'],
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  await convertNodeType(
    { nodeIds: [...selectedIds] as NodeId[], targetType },
    source.context,
  );
}
