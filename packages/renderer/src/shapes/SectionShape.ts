import { Graphics, Text } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { attachContainerLabel, syncContainerLabel, syncContainerLabelViewport } from './helpers';
import { CONTAINER_LABEL_COLOR, HOVER_OUTLINE_ALPHA } from '../config';

/**
 * Section is an organizational container that renders a low-opacity fill rect
 * and a label above its bounding box. It never clips its children and never
 * scales them on resize — those rules live in the engine. This shape just
 * draws what the model says.
 */
export class SectionShape extends BaseShape {
  private label: Text;
  private labelSelected = false;
  private labelHovered = false;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.label = attachContainerLabel(this.container, node);
  }

  override isViewportScaleDependent(): boolean {
    return true;
  }

  protected onCreate(): void {
    syncContainerLabel(this.label, this.node);
    syncContainerLabelViewport(this.label, this.context.state.getViewport().scale);
    this.redraw();
  }

  protected onUpdate(): void {
    syncContainerLabel(this.label, this.node);
    syncContainerLabelViewport(this.label, this.context.state.getViewport().scale);
    this.redraw();
  }

  override getLabel(): Text | null {
    return this.label;
  }

  override setLabelSelected(selected: boolean): void {
    this.labelSelected = selected;
    this.applyLabelTint();
  }

  override setLabelHovered(hovered: boolean): void {
    this.labelHovered = hovered;
    this.applyLabelTint();
  }

  private applyLabelTint(): void {
    const theme = this.context.state.getTheme();
    if (this.labelSelected) {
      this.label.style.fill = theme.selectionColor;
      this.label.alpha = 1;
    } else if (this.labelHovered) {
      this.label.style.fill = theme.selectionColor;
      this.label.alpha = HOVER_OUTLINE_ALPHA;
    } else {
      this.label.style.fill = CONTAINER_LABEL_COLOR;
      this.label.alpha = 1;
    }
  }

  protected drawShape(g: Graphics, inset = 0): void {
    const { width, height } = this.node.components.transform;
    g.rect(inset, inset, width - inset * 2, height - inset * 2);
  }
}
