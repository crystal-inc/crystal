import { filterToTopLevel, nodeSceneTargets } from '@repo/engine/scene';
import type { OperationResult } from '@repo/workspace/operations';
import { materializeSceneGeometry } from '@repo/renderer';
import { getCurrentDoc } from '../engine/currentDoc';
import { findScenePage } from '../engine/scenePage';
import { requireGraph } from '../stores/scene';
import { createSceneSelection } from '../selection/sceneSelection';
import { isSceneSelectionEditable } from '../selection/selectionEditDecision';
import { executeOperationAction } from '../workspace/workspaceOperationContext';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';

export const LAYER_ORDER_LABELS = {
  front: 'Bring to front',
  forward: 'Bring forward',
  backward: 'Send backward',
  back: 'Send to back',
} as const;
export type LayerOrderDirection = keyof typeof LAYER_ORDER_LABELS;

/** Order is back-to-front. Selected siblings keep their relative order. */
function reorderedSiblings(
  children: readonly string[],
  selected: ReadonlySet<string>,
  direction: LayerOrderDirection,
): string[] {
  if (direction === 'front' || direction === 'back') {
    const picked = children.filter((id) => selected.has(id));
    const rest = children.filter((id) => !selected.has(id));
    return direction === 'front' ? [...rest, ...picked] : [...picked, ...rest];
  }
  const next = [...children];
  if (direction === 'forward') {
    for (let i = next.length - 2; i >= 0; i--) {
      if (selected.has(next[i]!) && !selected.has(next[i + 1]!)) {
        [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
      }
    }
  } else {
    for (let i = 1; i < next.length; i++) {
      if (selected.has(next[i]!) && !selected.has(next[i - 1]!)) {
        [next[i], next[i - 1]] = [next[i - 1]!, next[i]!];
      }
    }
  }
  return next;
}

/** Reorder within each existing parent, including the canvas root. No reparenting or placement absorption. */
export async function reorderLayers(
  input: {
    readonly nodeIds: readonly string[];
    readonly direction: LayerOrderDirection;
  },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  const graph = context?.graph ?? requireGraph();
  const page = context?.page ?? findScenePage(doc, graph);
  if (!page)
    return {
      ok: false,
      error: {
        code: 'reorder-failed',
        message: 'Scene does not belong to the workspace document',
      },
    };
  const source = { ...context, doc, page, graph };
  const selection = createSceneSelection(nodeSceneTargets(input.nodeIds));
  if (!isSceneSelectionEditable(selection, source)) return { ok: true };
  try {
    return await executeOperationAction(
      doc,
      LAYER_ORDER_LABELS[input.direction],
      () => {
        if (!isSceneSelectionEditable(selection, source)) return { ok: true };
        const byParent = new Map<string | null, Set<string>>();
        for (const id of filterToTopLevel(graph, input.nodeIds)) {
          const node = graph.getNode(id);
          if (!node) continue;
          const siblings = byParent.get(node.parentId) ?? new Set<string>();
          siblings.add(id);
          byParent.set(node.parentId, siblings);
        }
        const affectedParents: string[] = [];
        const towardFront =
          input.direction === 'front' || input.direction === 'forward';
        for (const [parentId, selected] of byParent) {
          const children = graph.getChildIds(parentId);
          const next = reorderedSiblings(children, selected, input.direction);
          const positions = new Map(next.map((id, i) => [id, i]));
          const moves = children.flatMap((id, i) =>
            selected.has(id) && positions.get(id) !== i
              ? [{ id, index: positions.get(id)! }]
              : [],
          );
          // moveNode's slot is measured before removing the node itself.
          // Work from the destination end so other selected siblings stay stable.
          if (towardFront) moves.reverse();
          graph.batchUpdate(() => {
            for (const move of moves)
              graph.moveNode(
                move.id,
                parentId,
                move.index + (towardFront ? 1 : 0),
              );
          });
          if (moves.length > 0 && parentId !== null)
            affectedParents.push(parentId);
        }
        if (affectedParents.length > 0)
          materializeSceneGeometry(
            graph,
            affectedParents,
            context?.geometryProjection,
          );
        return { ok: true };
      },
      context,
    );
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'reorder-failed',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
