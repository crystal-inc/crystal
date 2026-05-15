import { Graphics, Text } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { attachContainerLabel, syncContainerLabel } from './helpers';

/**
 * Section is an organizational container that renders a low-opacity fill rect
 * and a label above its bounding box. It never clips its children and never
 * scales them on resize — those rules live in the engine. This shape just
 * draws what the model says.
 */
export class SectionShape extends BaseShape {
  private label: Text;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.label = attachContainerLabel(this.container, node);
  }

  protected onCreate(): void {
    syncContainerLabel(this.label, this.node);
    this.redraw();
  }

  protected onUpdate(): void {
    syncContainerLabel(this.label, this.node);
    this.redraw();
  }

  protected drawShape(g: Graphics, inset = 0): void {
    const { width, height } = this.node.components.transform;
    g.rect(inset, inset, width - inset * 2, height - inset * 2);
  }
}
