import type { NodeId } from '@repo/engine/nodes';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import {
  DETACH_FAILED_MESSAGE,
  detachInstances,
} from '@/features/editor/core/operations/component-nodes/detachInstance';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive ⌥⌘B behavior — detach whatever instances the selection holds.
 * The keyboard entry point, so it reads the selection itself and tolerates a
 * selection holding other things: a shortcut fires on whatever the user had
 * selected, not on a set someone curated for it.
 *
 * The canonical op puts the whole selection in ONE labeled workspace action, so
 * the gesture is a single undo entry and a step that fails takes the rest back
 * with it. It reports that failure rather than rejecting — the shortcut
 * dispatcher does not await this call, so a rejection would go unhandled.
 */
export async function detachInstanceFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  const result = await detachInstances(
    { instanceIds: [...selectedIds] as NodeId[] },
    source.context,
  );
  // A keystroke has no other channel: nothing on screen moved, so a silent
  // failure is indistinguishable from a shortcut that never fired.
  if (!result.ok) notify(DETACH_FAILED_MESSAGE, { severity: 'error' });
}
