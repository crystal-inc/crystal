import { Container, Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';

export class ClipRegion {
  readonly childContainer: Container;
  private mask: Graphics | null = null;

  constructor(parent: Container) {
    this.childContainer = new Container();
    parent.addChild(this.childContainer);
  }

  updateClip(node: BaseNode): void {
    if (!hasComponent(node, 'children')) return;
    const { width, height } = node.components.transform;
    const clip = node.components.children.clipContent ?? false;

    if (clip) {
      if (!this.mask) {
        this.mask = new Graphics();
        const parent = this.childContainer.parent;
        if (parent) parent.addChild(this.mask);
      }
      this.mask.clear();
      this.mask.rect(0, 0, width, height).fill({ color: 0xffffff });
      this.childContainer.mask = this.mask;
    } else if (this.mask) {
      this.childContainer.mask = null;
      this.mask.destroy();
      this.mask = null;
    }
  }

  /**
   * Unlink the mask reference so the parent's destroy chain doesn't try to
   * use an already-destroyed Graphics as a mask. The mask and childContainer
   * themselves are destroyed by the parent container's destroy({ children: true }).
   */
  detachMask(): void {
    this.childContainer.mask = null;
    this.mask = null;
  }
}
