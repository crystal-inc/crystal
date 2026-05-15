import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawDashedRoundedPath } from './helpers';

/** Figma slice orange (#FF7262). */
const SLICE_OUTLINE_COLOR = 0xff7262;
const SLICE_DASH = 10;
const SLICE_GAP = 5;
const SLICE_THICKNESS = 1;
const SLICE_CORNER_RADIUS = 6;

/**
 * Renders a slice as a dashed-outline-only rectangle with rounded corners.
 * `redraw()` overrides the default BaseShape fill/stroke pipeline.
 */
export class SliceShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  protected redraw(): void {
    this.graphics.clear();
    const { width, height } = this.node.components.transform;
    if (width <= 0 || height <= 0) return;

    drawDashedRoundedPath(
      this.graphics,
      [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ],
      {
        dash: SLICE_DASH,
        gap: SLICE_GAP,
        cornerRadius: SLICE_CORNER_RADIUS,
        color: SLICE_OUTLINE_COLOR,
        thickness: SLICE_THICKNESS,
      },
    );
  }

  protected drawShape(g: Graphics, _inset = 0): void {
    const { width, height } = this.node.components.transform;
    g.rect(0, 0, width, height);
  }
}
