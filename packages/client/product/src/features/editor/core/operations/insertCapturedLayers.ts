import {
  bindImageNodeAssets,
  validateSourceIR,
  type SourceImportIR,
} from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  insertNodeForest,
  SourceImportValidationError,
} from '@repo/workspace/operations';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { submitWorkspaceCommand } from '../workspace/workspaceActions';
import { placeRightOfContent } from './placement/placeRightOfContent';

export const INSERT_FROM_BROWSER_LABEL = 'Insert from browser';

/**
 * One captured page/element → the session's canvas page, at top level beside
 * the existing content, as one undo step; then selected and zoomed to.
 * Validation runs before any write, so an invalid capture leaves the document
 * untouched. Resolves to the inserted root ids.
 */
export async function insertCapturedLayers(
  session: CanvasSession,
  ir: SourceImportIR,
  options?: {
    signal?: AbortSignal;
    reveal?: boolean;
    replay?: {
      read(): readonly string[] | undefined;
      record(rootIds: readonly string[]): void;
    };
  },
): Promise<readonly string[]> {
  const validation = validateSourceIR(ir);
  if (!validation.ok)
    throw new SourceImportValidationError(validation.problems);
  const page = ir.pages[0];
  if (!page || ir.pages.length !== 1)
    throw new Error('A browser capture has exactly one page');
  const doc = session.document;
  const graph = session.binding.getGraph();
  const placementRootIds = new Set(page.rootIds);
  const roots = page.nodes.filter((node) => placementRootIds.has(node.id));
  const minX = Math.min(...roots.map((n) => n.components.transform.x));
  const minY = Math.min(...roots.map((n) => n.components.transform.y));
  const imported = bindImageNodeAssets(page);
  const rootIds = await submitWorkspaceCommand(doc, async () => {
    options?.signal?.throwIfAborted();
    if (!session.binding.isCurrent() || session.binding.getGraph() !== graph)
      throw new Error('The canvas page changed during import.');
    const accepted = options?.replay?.read();
    if (accepted) return accepted;

    let inserted: readonly string[] = [];
    await session.state.commit(INSERT_FROM_BROWSER_LABEL, (scene) => {
      options?.signal?.throwIfAborted();
      if (!session.binding.isCurrent() || session.binding.getGraph() !== graph)
        throw new Error('The canvas page changed during import.');
      const target = placeRightOfContent(graph);
      const nodes = imported.map(
        (node): BaseNode =>
          node.parentId === null
            ? {
                ...node,
                components: {
                  ...node.components,
                  transform: {
                    ...node.components.transform,
                    x: node.components.transform.x - minX + target.x,
                    y: node.components.transform.y - minY + target.y,
                  },
                },
              }
            : node,
      );
      scene.batchUpdate(() => {
        doc.stageBinaryResourcesForAtomic({
          fonts: ir.fonts ?? [],
          images: [...ir.assets]
            .filter(([id]) => !doc.hasImage(id))
            .map(([id, bytes]) => ({ id, bytes })),
        });
        insertNodeForest(scene, nodes);
        // Forest insertion drops degenerate nodes. The receipt records surviving roots.
        inserted = roots
          .map((node) => node.id)
          .filter((id) => scene.getNodeLive(id) !== undefined);
        if (inserted.length) options?.replay?.record(inserted);
      });
    });
    if (options?.replay && doc.persistenceDurability === 'browser')
      await doc.flushPersistence();
    return inserted;
  });
  if (options?.reveal !== false) {
    session.state.select(nodeSceneTargets(rootIds));
    zoomToNodes(doc, rootIds, session.binding.state);
  }
  return rootIds;
}
