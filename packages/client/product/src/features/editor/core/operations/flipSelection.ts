import type { CanvasSession } from '../workspace/canvasSession';
import type { FlipAxis } from '@repo/engine/geometry';
import type { CanvasStateProvider } from '@repo/renderer';
import { publishedSelectionFlipPatches } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';

const activeDocuments = new WeakSet<WorkspaceDoc>();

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

    const label =
      axis === 'horizontal'
        ? EDIT_LABEL.flipHorizontal
        : EDIT_LABEL.flipVertical;
    await state.commit(label, (scene) => {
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
