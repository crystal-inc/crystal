import { resolveSelectionEditDecision } from '@repo/renderer/selection';
import type { SceneSelection } from './sceneSelection';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import { getCurrentDoc } from '../engine/currentDoc';
import { findScenePage } from '../engine/scenePage';
import { useSceneStore } from '../stores/scene';
import { isWorkspaceEditable } from '../workspace/workspaceEditAuthority';

/**
 * Shared command/menu permission for the captured scene and exact selection.
 * `edit: 'lock'` is a command that changes only the selection's lock, which a
 * lock never refuses (otherwise a locked layer could never be unlocked).
 */
export function isSceneSelectionEditable(
  selection: SceneSelection,
  context?: WorkspaceSceneContext,
  edit: 'any' | 'lock' = 'any',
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
      edit === 'lock',
    ).enabled
  );
}
