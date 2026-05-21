import { Container, Graphics } from 'pixi.js';
import type { EngineContext } from '../../core/EnginePlugin';
import type { EditingState } from '../../types';
import type { TextLayoutSnapshot } from '../../shapes/text/TextShape';
import { buildSelectionRects } from '../../shapes/text/selectionRects';
import { getEffectiveWorldTransform } from '../../core/effectiveTransform';

/** Alpha applied to selection-rectangle fills. */
const SELECTION_FILL_ALPHA = 0.3;

/**
 * Rebuild the selection-rectangle children of `container` for the editing
 * state pointing at `nodeId`. Mutates the container's children — clears
 * everything and pushes a single Graphics with all rects fanned out.
 *
 * N is small (one rect per visible line touched by the range) and the
 * lines/runs change shape under typing, so rebuilding from scratch each
 * tick is cheaper than diffing.
 */
export function drawSelection(
  container: Container,
  ctx: EngineContext,
  snapshot: TextLayoutSnapshot,
  editing: EditingState,
  nodeId: string,
): void {
  for (const child of container.removeChildren()) child.destroy();

  if (editing.selectionStart === null || editing.selectionEnd === null) return;

  const rects = buildSelectionRects(
    editing.selectionStart,
    editing.selectionEnd,
    snapshot.layout,
    snapshot.boxWidth,
  );
  if (rects.length === 0) return;

  const graph = ctx.state.getGraph();
  const viewport = ctx.state.getViewport();
  const world = getEffectiveWorldTransform(
    graph,
    ctx.worldTransformCache,
    ctx.presence,
    nodeId,
  );
  const theme = ctx.state.getTheme();
  const colorHex = theme.selectionColor;

  const g = new Graphics();
  for (const r of rects) {
    // Node-local → screen, mirroring drawCaret's transform so caret + band
    // never disagree on geometry. Rotated text nodes remain v1-unsupported.
    const screenX = (world.x + r.x) * viewport.scale + viewport.x;
    const screenY = (world.y + r.y) * viewport.scale + viewport.y;
    const screenW = r.width * viewport.scale;
    const screenH = r.height * viewport.scale;
    g.rect(screenX, screenY, screenW, screenH).fill({ color: colorHex, alpha: SELECTION_FILL_ALPHA });
  }
  container.addChild(g);
}
