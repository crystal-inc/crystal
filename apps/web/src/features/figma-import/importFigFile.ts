import { generateId } from '@repo/shared/utils/id';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import type { Workspace, Page } from '@repo/engine/workspace';
import type { SerializedSceneSnapshot } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { parseFigFile } from './parseFigFile';
import { buildTree } from './buildTree';
import { convertFigmaTree } from './convertNode';

export async function importFigFile(
  file: File,
): Promise<{ workspace: Workspace; pages: Page[] }> {
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  const tree = buildTree(nodeChanges);

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');

  if (canvasNodes.length === 0) {
    throw new Error('No pages found in .fig file');
  }

  const wsId = generateId();
  const now = Date.now();
  const pages: Page[] = [];
  const pageIds: string[] = [];

  for (const canvas of canvasNodes) {
    const pageId = generateId();
    const { nodes, rootIds } = convertFigmaTree(canvas.children, blobs, zipImages);

    const nodesRecord: Record<string, BaseNode> = {};
    for (const node of nodes) {
      nodesRecord[node.id] = node;
    }

    const scenePageId = generateId();
    const scene: SerializedSceneSnapshot = {
      formatVersion: 1,
      nodes: nodesRecord,
      pages: [{ id: scenePageId, name: canvas.node.name ?? `Page ${pages.length + 1}` }],
      pageChildren: { [scenePageId]: rootIds },
      activePageId: scenePageId,
    };

    pages.push({
      id: pageId,
      workspaceId: wsId,
      name: canvas.node.name ?? `Page ${pages.length + 1}`,
      scene,
      viewport: { ...DEFAULT_VIEWPORT },
    });

    pageIds.push(pageId);
  }

  const workspace: Workspace = {
    id: wsId,
    name: file.name.replace(/\.fig$/i, ''),
    createdAt: now,
    updatedAt: now,
    activePageId: pageIds[0],
    pageIds,
    canvasBackground: { pattern: 'dots', color: '#f5f5f5' },
  };

  return { workspace, pages };
}
