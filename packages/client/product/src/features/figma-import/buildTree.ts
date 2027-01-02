import { FigImportError } from './FigImportError';
import type { InstanceChanges } from './instanceChanges';
import type { FigmaNodeChange as NodeChange } from './parseFigFile';

export interface FigmaTreeNode {
  node: NodeChange;
  type: string;
  children: FigmaTreeNode[];
  /** What the designer changed in an instance, once read (`authoredChangesOf`);
   *  all that a copy changes. */
  changes?: InstanceChanges;
  /** The component layer such a copy was made from. */
  copyOf?: FigmaTreeNode;
}

function guidKey(guid: { sessionID: number; localID: number }): string {
  return `${guid.sessionID}:${guid.localID}`;
}

export function buildTree(nodeChanges: NodeChange[]): FigmaTreeNode {
  const nodeMap = new Map<string, FigmaTreeNode>();

  for (const nc of nodeChanges) {
    if (!nc.guid) continue;
    const key = guidKey(nc.guid);
    if (nodeMap.has(key)) {
      throw new FigImportError(
        'invalid-hierarchy',
        `Invalid .fig tree: duplicate GUID ${key}`,
      );
    }
    nodeMap.set(key, { node: nc, type: nc.type ?? 'NONE', children: [] });
  }

  // Validate the parent graph before linking children. Corrupt archives can
  // otherwise create recursive structures that overflow during conversion.
  const parents = new Map<string, string>();
  for (const nc of nodeChanges) {
    if (!nc.guid || !nc.parentIndex) continue;
    const key = guidKey(nc.guid);
    const parentKey = guidKey(nc.parentIndex.guid);
    if (key === parentKey)
      throw new FigImportError(
        'invalid-hierarchy',
        `Invalid .fig tree: self-parent ${key}`,
      );
    if (nodeMap.has(parentKey)) parents.set(key, parentKey);
  }
  const done = new Set<string>();
  for (const start of parents.keys()) {
    if (done.has(start)) continue;
    const path = new Set<string>();
    let current: string | undefined = start;
    while (current && !done.has(current)) {
      if (path.has(current))
        throw new FigImportError(
          'invalid-hierarchy',
          `Invalid .fig tree: parent cycle at ${current}`,
        );
      path.add(current);
      current = parents.get(current);
    }
    for (const key of path) done.add(key);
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
    throw new FigImportError(
      'missing-document',
      'No DOCUMENT root node found in .fig file',
    );
  }

  return root;
}
