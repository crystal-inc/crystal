import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawDashedRect } from './helpers';

/** Figma slice orange (#FF7262). */
const SLICE_OUTLINE_COLOR = 0xff7262;
const SLICE_DASH = 4;
const SLICE_GAP = 4;
const SLICE_THICKNESS = 1;

/**
 * Renders a slice as a dashed-outline-only rectangle. No fills, no strokes,
 * no effects. `redraw()` is overridden to bypass BaseShape's default
 * fill/stroke pipeline entirely.
 */
export class SliceShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  protected redraw(): void {
    this.graphics.clear();
    const { width, height } = this.node.components.transform;
    drawDashedRect(this.graphics, 0, 0, width, height, {
      dash: SLICE_DASH,
      gap: SLICE_GAP,
      color: SLICE_OUTLINE_COLOR,
      thickness: SLICE_THICKNESS,
    });
  }

  protected drawShape(g: Graphics, _inset = 0): void {
    const { width, height } = this.node.components.transform;
    g.rect(0, 0, width, height);
  }
}
