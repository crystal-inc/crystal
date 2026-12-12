import {
  createSetPropertyIntent,
  planEditIntent,
} from '@repo/engine/operations';
import { componentFieldTarget } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';

const VISIBLE = componentFieldTarget('appearance', ['visible']);

/**
 * Shift+Cmd/Ctrl+H: show or hide the selection, the same write the layers
 * row's eye commits. A selection with any visible layer is hidden; an
 * all-hidden one is shown. Layers the engine refuses to edit (its property
 * decision: locked, instance layers, read-only) are left as they are. One
 * labelled workspace action, so one undo step.
 */
export async function toggleVisibilityFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  const graph = source?.graph;
  if (!source || !graph) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  const doc = source.context?.doc ?? getCurrentDoc();
  const page = source.context?.page ?? (doc && findScenePage(doc, graph));
  if (!doc || !page) return;

  const nodes = [...selectedIds].flatMap((id) => graph.getNode(id) ?? []);
  const show = nodes.every((node) => !node.components.appearance.visible);
  const planning = {
    pageId: page.id,
    graph,
    components: doc.componentIndex,
  };
  const intents = nodes
    .filter((node) => node.components.appearance.visible !== show)
    .map((node) =>
      createSetPropertyIntent(nodeSceneTarget(node.id), VISIBLE, show),
    )
    .filter((intent) => planEditIntent(planning, intent).ok);
  await commitEditIntents(
    show ? 'Show selection' : 'Hide selection',
    intents,
    graph,
    undefined,
    source.context?.captureSelection,
    true,
    source.context,
  );
}
