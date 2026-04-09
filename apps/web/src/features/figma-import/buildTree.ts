import type { FigmaNodeChange as NodeChange } from './parseFigFile';

export interface FigmaTreeNode {
  node: NodeChange;
  type: string;
  children: FigmaTreeNode[];
}

function guidKey(guid: { sessionID: number; localID: number }): string {
  return `${guid.sessionID}:${guid.localID}`;
}

export function buildTree(nodeChanges: NodeChange[]): FigmaTreeNode {
  const nodeMap = new Map<string, FigmaTreeNode>();

  for (const nc of nodeChanges) {
    if (!nc.guid) continue;
    const key = guidKey(nc.guid);
    nodeMap.set(key, { node: nc, type: nc.type ?? 'NONE', children: [] });
  }

  let root: FigmaTreeNode | null = null;

  for (const nc of nodeChanges) {
    if (!nc.guid) continue;
    const key = guidKey(nc.guid);
    const treeNode = nodeMap.get(key)!;

    if (!nc.parentIndex) {
      root = treeNode;
      continue;
    }

    const parentKey = guidKey(nc.parentIndex.guid);
    const parent = nodeMap.get(parentKey);
    if (parent) {
      parent.children.push(treeNode);
    }
  }

  for (const treeNode of nodeMap.values()) {
    treeNode.children.sort((a, b) => {
      const posA = a.node.parentIndex?.position ?? '';
      const posB = b.node.parentIndex?.position ?? '';
      return posA < posB ? -1 : posA > posB ? 1 : 0;
    });
  }

  if (!root) {
    throw new Error('No DOCUMENT root node found in .fig file');
  }

  return root;
}
