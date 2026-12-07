import { findScenePage } from '../engine/scenePage';
import type { CanvasSession } from './canvasSession';

/** The page the canvas shows and its graph, or `null` while it shows none. A reader
 * that may run with the scene detached (after an await, from a subscription) uses
 * this rather than the binding's throwing getters, so a detached scene reads as a
 * changed one. */
export function attachedCanvasScene(
  canvas: Pick<CanvasSession, 'document' | 'binding'>,
) {
  const graph = canvas.binding.state.scene.getState().graph;
  const page = graph ? findScenePage(canvas.document, graph) : undefined;
  return graph && page ? { graph, page } : null;
}
