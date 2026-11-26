import { holdImportPlace } from './landing/holdImportPlace';
import { findScenePage } from '../engine/scenePage';
import {
  validateSourceIRSteps,
  type SourceImportIR,
} from '@repo/engine/import';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  runStepsInSlices,
  SourceImportValidationError,
} from '@repo/workspace/operations';
import { LANDING_WRITE_SLICES } from './landing/landingWriteSlices';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { placeRightOfContent } from './placement/placeRightOfContent';

export const INSERT_FROM_BROWSER_LABEL = 'Insert from browser';

/**
 * One captured page/element → the session's canvas page, at top level beside
 * the existing content, as one undo step once it shows. A frame, outside
 * undo history, holds its place at once
 * (shown and zoomed to), the content lands hidden behind it and appears at
 * once wherever the frame is by then; then it is selected, if its page is
 * still the one shown. Validation runs before any write. Resolves to the
 * inserted root ids (none when the user removed the frame meanwhile). A large IR is validated in frame-sized turns.
 */
export async function insertCapturedLayers(
  session: CanvasSession,
  ir: SourceImportIR,
): Promise<readonly string[]> {
  const validation = await runStepsInSlices(
    validateSourceIRSteps(ir),
    LANDING_WRITE_SLICES,
  );
  if (!validation.ok)
    throw new SourceImportValidationError(validation.problems);
  const page = ir.pages[0];
  if (!page || ir.pages.length !== 1)
    throw new Error('A browser capture has exactly one page');
  const doc = session.document;
  const graph = session.binding.getGraph();
  const pageId = findScenePage(doc, graph)?.id;
  if (!pageId) throw new Error('The canvas shows no page');
  const root = page.nodes.find((node) => node.id === page.rootIds[0]);
  const size = root?.components.transform ?? { width: 100, height: 100 };
  const held = await holdImportPlace({
    doc,
    pageId,
    label: INSERT_FROM_BROWSER_LABEL,
    engine: session.getEngine(),
    frame: {
      ...placeRightOfContent(graph, size),
      width: size.width,
      height: size.height,
      name: root?.name ?? 'Page',
    },
  });
  zoomToNodes(doc, held.placeholderIds(), session.binding.state);
  const shown = await held.fill(ir);
  // Only the declared roots are selected, never a definition beside them.
  const landed = new Set(shown?.values() ?? []);
  const rootIds = page.rootIds.filter(
    (id) => landed.has(id) && graph.getNode(id) !== undefined,
  );
  // Not when the user went to another page (or view) meanwhile.
  const stillShown =
    session.binding.isCurrent() && session.binding.getGraph() === graph;
  if (rootIds.length > 0 && stillShown)
    session.state.select(nodeSceneTargets(rootIds));
  return rootIds;
}
