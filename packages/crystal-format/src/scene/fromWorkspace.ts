import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { emptyDocument, withNode } from '../model/document';
import type { CrystalDocument } from '../model/types';
import { crystalNodeFromBaseNode } from './nodeConversion';
import { tokenSetsFromStore } from './tokensConversion';

/** Appends one page's nodes to `into`, parents before children, siblings in `getChildIds` order. */
export function fromSceneGraph(graph: SceneGraph, pageId: string, into: CrystalDocument): CrystalDocument {
  let doc = into;
  const visit = (parentId: string | null): void => {
    for (const id of graph.getChildIds(parentId)) {
      const node = graph.getNode(id);
      if (!node) continue;
      doc = withNode(doc, crystalNodeFromBaseNode(node, pageId));
      visit(id);
    }
  };
  visit(null);
  return doc;
}

export function fromWorkspace(workspace: WorkspaceDoc): CrystalDocument {
  const tokens = tokenSetsFromStore(workspace.tokenStore);
  let doc: CrystalDocument = {
    ...emptyDocument(),
    ...tokens,
    pages: workspace.getPages().map((page) => ({ id: page.id, name: page.name })),
  };
  for (const page of workspace.getPages()) doc = fromSceneGraph(page.sceneGraph, page.id, doc);
  return doc;
}
