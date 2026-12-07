import { findScenePage } from '../engine/scenePage';
import type { SourceImportIR } from '@repo/engine/import';
import { nodeSceneTargets } from '@repo/engine/scene';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { placeCapturedLayers } from './placeCapturedLayers';

/**
 * The user's Insert: one captured page/element → the page `session` shows, through
 * {@link placeCapturedLayers}, with the held frame shown and zoomed to at once and the
 * landed roots selected, if their page is still the one shown. Resolves to the inserted
 * root ids (none when the user removed the frame meanwhile).
 */
export async function insertCapturedLayers(
  session: CanvasSession,
  ir: SourceImportIR,
  options: { readonly signal?: AbortSignal } = {},
): Promise<readonly string[]> {
  const doc = session.document;
  const graph = session.binding.getGraph();
  const pageId = findScenePage(doc, graph)?.id;
  if (!pageId) throw new Error('The canvas shows no page');
  const rootIds = await placeCapturedLayers(
    { doc, pageId, engine: session.getEngine() },
    ir,
    {
      ...options,
      onHeld: (placeholderIds) =>
        zoomToNodes(doc, placeholderIds, session.binding.state),
    },
  );
  // Not when the user went to another page (or view) meanwhile.
  const stillShown =
    session.binding.isCurrent() && session.binding.getGraph() === graph;
  if (rootIds.length > 0 && stillShown)
    session.state.select(nodeSceneTargets(rootIds));
  return rootIds;
}
