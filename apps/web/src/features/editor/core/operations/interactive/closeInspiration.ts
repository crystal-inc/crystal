import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

interface CloseInspirationTeardown {
  proposalIds: string[];
  chosenId: string;
  baseX: number;
}

/**
 * Inspiration teardown — commits the user's variant choice as ONE undoable
 * action: every non-chosen proposal frame is removed, and the chosen frame is
 * repositioned to the base/main slot (`baseX`). Lands as a single undo step
 * labeled "Wybierz wariant".
 *
 * Pure teardown only — resetting the session store is the caller's concern
 * (the `close` returned by `useInspiration` calls the store reset afterwards).
 */
export async function closeInspiration(teardown: CloseInspirationTeardown): Promise<void> {
  const doc = getCurrentDoc();
  if (!doc) return;

  const { proposalIds, chosenId, baseX } = teardown;
  await doc.atomic('Wybierz wariant', () => {
    const graph = requireGraph();
    for (const id of proposalIds) {
      if (id !== chosenId) graph.removeNode(id);
    }
    graph.updateComponent(chosenId, 'transform', { x: baseX });
  });
}
