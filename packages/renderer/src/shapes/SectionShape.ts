import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';

/**
 * Section is an organizational container that renders a low-opacity fill rect.
 * It never clips its children and never scales them on resize — those rules
 * live in the engine. Container label is rendered separately by
 * `ContainerLabelRenderer`. This shape just draws the rect.
 */
export class SectionShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  protected onCreate(): void { this.redraw(); }
  protected onUpdate(): void { this.redraw(); }

  protected drawShape(g: Graphics, inset = 0): void {
    const { width, height } = this.node.components.transform;
    g.rect(inset, inset, width - inset * 2, height - inset * 2);
  }
}
