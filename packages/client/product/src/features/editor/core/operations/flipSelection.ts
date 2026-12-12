import type { CanvasSession } from '../workspace/canvasSession';
import { flipTransform, type FlipAxis } from '@repo/engine/geometry';
import { componentFieldTarget, type BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import type { SceneTarget } from '@repo/engine/scene';
import {
  publishedSelectionFlipPatches,
  type CanvasStateProvider,
} from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';

const activeDocuments = new WeakSet<WorkspaceDoc>();

const FLIP_TARGET = {
  flipHorizontal: componentFieldTarget('transform', ['flipHorizontal']),
  rotation: componentFieldTarget('transform', ['rotation']),
  skew: componentFieldTarget('transform', ['skew']),
} as const;

/** The undo label for a flip on `axis`. */
export function flipLabel(axis: FlipAxis): string {
  return axis === 'horizontal'
    ? EDIT_LABEL.flipHorizontal
    : EDIT_LABEL.flipVertical;
}

/**
 * Flip each element in place, about its own box: the intents for a single
 * selection (or targets a published scope box cannot reach), where
 * `flipSelection` mirrors a multi-selection across its shared box.
 */
export function flipEditIntents(
  entries: readonly { readonly target: SceneTarget; readonly node: BaseNode }[],
  axis: FlipAxis,
): EditIntent[] {
  return entries.flatMap(({ target, node }) => {
    const next = flipTransform(
      {
        flipHorizontal: node.components.transform.flipHorizontal ?? false,
        rotation: node.components.transform.rotation,
        skew: node.components.transform.skew,
      },
      axis,
    );
    return [
      createSetPropertyIntent(
        target,
        FLIP_TARGET.flipHorizontal,
        next.flipHorizontal,
      ),
      createSetPropertyIntent(target, FLIP_TARGET.rotation, next.rotation),
      createSetPropertyIntent(target, FLIP_TARGET.skew, next.skew),
    ];
  });
}

/**
 * Reflect a multi-selection in renderer-published scope boxes and commit the
 * complete patch map as one workspace action and one scene transaction.
 */
export async function flipSelection(
  nodeIds: readonly string[],
  axis: FlipAxis,
  canvas?: CanvasSession,
  capturedState?: CanvasStateProvider,
): Promise<void> {
  if (nodeIds.length < 2) return;
  const doc = canvas?.document ?? getCurrentDoc();
  if (!doc || activeDocuments.has(doc)) return;

  activeDocuments.add(doc);
  try {
    const state = capturedState ?? canvas?.state ?? createStateProvider();
    const graph = state.getGraph();
    const patches = publishedSelectionFlipPatches({
      selectedIds: new Set(nodeIds),
      graph,
      presence: (canvas?.presence ?? presenceProvider).getLocalPresence(),
      axis,
    });
    if (patches === null) return;

    await state.commit(flipLabel(axis), (scene) => {
      scene.batchUpdate(() => {
        for (const [id, patch] of patches) {
          scene.updateComponent(id, 'transform', patch);
        }
      });
    });
  } finally {
    activeDocuments.delete(doc);
  }
}
