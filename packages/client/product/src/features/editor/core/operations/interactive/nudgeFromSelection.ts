import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import {
  isTargetLockedOnCanvas,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  nudgeDelta,
  nudgeTargets,
  type NudgeDirection,
  type NudgeStep,
} from '@/features/editor/core/operations/nudgeTargets';
import { flowContainerOf } from '@repo/engine/layout';
import { reorderInFlow } from '@/features/editor/core/operations/reorderInFlow';

/**
 * Interactive arrow-key behavior: what one press does to the current selection.
 *
 * A layer laid out by an auto layout flow has computed x/y, so an arrow moves
 * it along the flow order instead (`reorderInFlow`); every other layer is
 * nudged by pixels (`nudgeTargets`): 1 for `nudge`, 10 for `big-nudge`.
 * Absolute-positioned children of an auto layout frame are pixel-nudged like
 * any other layer.
 *
 * A selection that includes flow children reorders those and leaves its other
 * members alone, so one press is always ONE kind of edit and ONE undo entry.
 *
 * An arrow key is a canvas act: a layer that is locked, or inside a locked
 * layer (the engine's `isTargetLockedOnCanvas`), stays where it is.
 */
export async function nudgeFromSelection(
  direction: NudgeDirection,
  step: NudgeStep,
  context?: WorkspaceSceneContext,
  selection: ReturnType<
    typeof useSelectionStore.getState
  >['selection'] = useSelectionStore.getState().selection,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  const graph = context?.graph ?? useSceneStore.getState().graph;
  const page =
    context?.page ?? (doc && graph ? findScenePage(doc, graph) : undefined);
  if (!doc || !graph || !page) return { ok: true };
  const source = { pageId: page.id, graph, components: doc.componentIndex };

  const targets = [...selection.targets.values()];
  if (targets.length === 0) return { ok: true };

  const flowChildIds: string[] = [];
  const pixelTargets: SceneTarget[] = [];
  for (const target of targets) {
    if (isTargetLockedOnCanvas(graph, target)) continue;
    const resolved = resolveSceneTarget({ ...source, target });
    if (!resolved) continue;
    const parent =
      resolved.parentTarget === null
        ? null
        : resolveSceneTarget({ ...source, target: resolved.parentTarget });
    if (flowContainerOf(resolved.node, parent?.node) === null) {
      pixelTargets.push(target);
    } else if (target.kind === 'node') {
      // A flow layer inside an instance is laid out by its component and
      // cannot be reordered from here; it neither moves nor nudges.
      flowChildIds.push(target.nodeId);
    }
  }

  if (flowChildIds.length > 0) {
    return reorderInFlow({ nodeIds: flowChildIds, direction }, context);
  }
  if (pixelTargets.length === 0) return { ok: true };
  return nudgeTargets(
    {
      targets: pixelTargets,
      delta: nudgeDelta(direction, step),
    },
    context,
  );
}
