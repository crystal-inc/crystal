import type { Contract } from '@repo/code-link/contract';
import type { WorkspaceDoc } from '@repo/workspace';

/** What the design calls a layer a contract speaks of; one inside an instance has its component's name. */
export function layerName(
  doc: WorkspaceDoc,
  contract: Contract,
  id: string,
): string {
  const graph = contract.link
    ? doc.getPage(contract.link.pageId)?.sceneGraph
    : undefined;
  const master = contract.nodes[id]?.master;
  return (
    graph?.getNode(id)?.name ??
    (master ? graph?.getNode(master)?.name : undefined) ??
    id
  );
}
