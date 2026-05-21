import type { Graphics } from 'pixi.js';
import { cssToPixi } from '@repo/paint';
import type { EngineContext } from '../../core/EnginePlugin';
import type { EditingState } from '../../types';
import type { TextLayoutSnapshot } from '../../shapes/text/TextShape';
import { mapPMPosToLayout } from '../../shapes/text/caretPosition';
import { getEffectiveWorldTransform } from '../../core/effectiveTransform';

/** On-screen caret width in CSS pixels — rendered on the UI layer. */
const CARET_SCREEN_PX_WIDTH = 1;

/**
 * Draw the caret rectangle into `graphics` for the editing state pointing at
 * `nodeId`. Mutates the passed Graphics — caller is responsible for clearing
 * and re-issuing the call each tick.
 *
 * storedMarks aren't surfaced through the editing-state shim yet — the caret
 * fontSize/color fallback uses the layout's first run when present (see
 * `mapPMPosToLayout`), which covers the common "empty paragraph at start of
 * doc" case without a marks round-trip.
 */
export function drawCaret(
  graphics: Graphics,
  ctx: EngineContext,
  snapshot: TextLayoutSnapshot,
  editing: EditingState,
  nodeId: string,
): void {
  const caretPos = mapPMPosToLayout(
    editing.cursorPos,
    snapshot.layout,
    snapshot.boxWidth,
    null,
  );

  const graph = ctx.state.getGraph();
  const viewport = ctx.state.getViewport();
  const world = getEffectiveWorldTransform(
    graph,
    ctx.worldTransformCache,
    ctx.presence,
    nodeId,
  );

  // Node-local → world → screen. Rotated text nodes aren't supported yet
  // (caret would need the full rotation matrix applied to the node-local
  // offset); v1 assumes the rotation is 0 for the editing node, matching
  // how SelectionHandler refuses to enter editing on rotated nodes.
  const screenX = (world.x + caretPos.x) * viewport.scale + viewport.x;
  const screenY = (world.y + caretPos.y) * viewport.scale + viewport.y;
  const screenHeight = caretPos.height * viewport.scale;
  // Caret stays ~1 CSS pixel wide regardless of zoom — the overlay renders
  // on the UI layer (screen-space), so width is literal screen px.
  const screenWidth = CARET_SCREEN_PX_WIDTH;

  const colorHex = cssToPixi(caretPos.color);
  graphics.rect(screenX, screenY, screenWidth, screenHeight).fill({ color: colorHex });
}
