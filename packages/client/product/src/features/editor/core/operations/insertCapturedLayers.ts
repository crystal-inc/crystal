import { LANDING_WRITE_SLICES } from './landing/landingWriteSlices';
import { landOnCanvas } from './landing/landOnCanvas';
import { findScenePage } from '../engine/scenePage';
import {
  bindImageNodeAssets,
  validateSourceIR,
  type SourceImportIR,
} from '@repo/engine/import';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  insertNodeForestInSlices,
  SourceImportValidationError,
} from '@repo/workspace/operations';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { placeRightOfContent } from './placement/placeRightOfContent';
import { movePageRootsTo } from './placement/movePageRootsTo';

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
): Promise<readonly string[]> {
  const validation = validateSourceIR(ir);
  if (!validation.ok)
    throw new SourceImportValidationError(validation.problems);
  const page = ir.pages[0];
  if (!page || ir.pages.length !== 1)
    throw new Error('A browser capture has exactly one page');
  const doc = session.document;
  const graph = session.binding.getGraph();
  const target = placeRightOfContent(graph);
  const placementRootIds = new Set(page.rootIds);
  const roots = page.nodes.filter((node) => placementRootIds.has(node.id));
  const nodes = bindImageNodeAssets(movePageRootsTo(page, target));
  const commit = () =>
    session.state.commit(INSERT_FROM_BROWSER_LABEL, async (scene) => {
      doc.stageBinaryResourcesForAtomic({
        fonts: ir.fonts ?? [],
        images: [...ir.assets]
          .filter(([id]) => !doc.hasImage(id))
          .map(([id, bytes]) => ({ id, bytes })),
      });
      await insertNodeForestInSlices(scene, nodes, LANDING_WRITE_SLICES);
    });
  // A large page lands hidden and shows at once; select and frame it then.
  const pageId = findScenePage(doc, graph)?.id;
  if (pageId) {
    const { settled } = await landOnCanvas(
      { pageId, label: INSERT_FROM_BROWSER_LABEL, engine: session.getEngine() },
      commit,
    );
    await settled;
  } else await commit();
  // The forest insert drops degenerate nodes; only what landed is selected.
  const rootIds = roots
    .map((node) => node.id)
    .filter((id) => graph.getNode(id) !== undefined);
  session.state.select(nodeSceneTargets(rootIds));
  zoomToNodes(doc, rootIds, session.binding.state);
  return rootIds;
}
