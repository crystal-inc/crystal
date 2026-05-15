import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawDashedRoundedPath } from './helpers';

/** Subtle gray — readable but unobtrusive on the default canvas (#f6f7f8). */
const SLICE_OUTLINE_COLOR = 0xbbbbbb;
/** Screen-px sizes — converted to world units in redraw via viewport.scale. */
const SLICE_DASH_PX = 10;
const SLICE_GAP_PX = 5;
const SLICE_THICKNESS_PX = 1;
const SLICE_CORNER_RADIUS_PX = 6;

/**
 * Renders a slice as a screen-stable dashed-outline rectangle with rounded
 * corners — outline thickness, dash, gap, and corner radius all stay at the
 * same visual size regardless of zoom level (NodeSyncRenderer triggers a
 * redraw whenever `viewport.scale` changes).
 */
export class SliceShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  override isViewportScaleDependent(): boolean {
    return true;
  }

  protected redraw(): void {
    this.graphics.clear();
    const { width, height } = this.node.components.transform;
    if (width <= 0 || height <= 0) return;

    const viewport = this.context.state.getViewport();
    drawDashedRoundedPath(
      this.graphics,
      [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ],
      {
        dash: SLICE_DASH_PX,
        gap: SLICE_GAP_PX,
        cornerRadius: SLICE_CORNER_RADIUS_PX,
        color: SLICE_OUTLINE_COLOR,
        thickness: SLICE_THICKNESS_PX,
        viewportScale: viewport.scale,
      },
    );
  }

  protected drawShape(g: Graphics, _inset = 0): void {
    const { width, height } = this.node.components.transform;
    g.rect(0, 0, width, height);
  }
}
