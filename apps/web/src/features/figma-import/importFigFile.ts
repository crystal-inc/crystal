import { generateId } from '@repo/shared/utils/id';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { DEFAULT_CANVAS_BACKGROUND } from '@repo/engine/workspace';
import type { SerializedWorkspace, SerializedPage } from '@repo/engine/workspace';
import type { SerializedSceneSnapshot } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { parseFigFile } from './parseFigFile';
import { buildTree } from './buildTree';
import { convertFigmaTree } from './convertNode';

export async function importFigFile(
  file: File,
): Promise<{ workspace: SerializedWorkspace; pages: SerializedPage[] }> {
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  const tree = buildTree(nodeChanges);

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');

  if (canvasNodes.length === 0) {
    throw new Error('No pages found in .fig file');
  }

  const wsId = generateId();
  const now = Date.now();
  const pages: SerializedPage[] = [];
  const pageIds: string[] = [];

  for (const canvas of canvasNodes) {
    const pageId = generateId();
    const { nodes, rootIds } = convertFigmaTree(canvas.children, blobs, zipImages);

    const nodesRecord: Record<string, BaseNode> = {};
    for (const node of nodes) {
      nodesRecord[node.id] = node;
    }

    const scene: SerializedSceneSnapshot = {
      formatVersion: 1,
      nodes: nodesRecord,
      rootIds,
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

  const workspace: SerializedWorkspace = {
    id: wsId,
    name: file.name.replace(/\.fig$/i, ''),
    createdAt: now,
    updatedAt: now,
    activePageId: pageIds[0],
    pageIds,
    settings: { canvasBackground: { ...DEFAULT_CANVAS_BACKGROUND } },
  };

  return { workspace, pages };
}
