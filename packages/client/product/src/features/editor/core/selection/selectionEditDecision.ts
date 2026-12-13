import { resolveSelectionEditDecision } from '@repo/renderer/selection';
import type { SceneSelection } from './sceneSelection';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import { getCurrentDoc } from '../engine/currentDoc';
import { findScenePage } from '../engine/scenePage';
import { useSceneStore } from '../stores/scene';
import { isWorkspaceEditable } from '../workspace/workspaceEditAuthority';

/**
 * Shared command/menu permission for the captured scene and exact selection.
 * A lock protects a layer, and everything inside it, from the canvas, so a
 * command refuses a locked selection by default. `lockedLayers: 'admit'` is
 * for a command a lock does not stop: one that changes only the lock (or a
 * locked layer could never be unlocked), or a deliberate edit from the Layers
 * panel such as a rename.
 */
export function isSceneSelectionEditable(
  selection: SceneSelection,
  context?: WorkspaceSceneContext,
  lockedLayers: 'refuse' | 'admit' = 'refuse',
): boolean {
  const doc = context?.doc ?? getCurrentDoc();
  const graph = context?.graph ?? useSceneStore.getState().graph;
  if (!doc || !graph || !isWorkspaceEditable(doc)) return false;
  const page = context?.page ?? findScenePage(doc, graph);
  return (
    !!page &&
    resolveSelectionEditDecision(
      selection,
      {
        pageId: page.id,
        graph,
        components: doc.componentIndex,
      },
      false,
      lockedLayers === 'admit',
    ).enabled
  );
}
