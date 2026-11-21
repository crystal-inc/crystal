import type { WorkspaceDoc } from '@repo/workspace';

type PageView = Pick<WorkspaceDoc, 'getPages'> & Partial<Pick<WorkspaceDoc, 'createNodePageLookup'>>;

/** Older hosted views expose live pages without the optional ownership index. */
export function workspaceNodePages(workspace: PageView): (id: string) => readonly string[] {
  return workspace.createNodePageLookup?.() ?? ((id) => {
    const owners: string[] = [];
    for (const page of workspace.getPages()) {
      if (page.sceneGraph.getNode(id)) owners.push(page.id);
    }
    return owners;
  });
}
