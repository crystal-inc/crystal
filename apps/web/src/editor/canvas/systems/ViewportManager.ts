import { Container } from 'pixi.js';
import { useViewportStore } from '../../../store/viewport';

export class ViewportManager {
  contentLayer: Container;

  constructor(contentLayer: Container) {
    this.contentLayer = contentLayer;
  }

  update(): void {
    const { x, y, scale } = useViewportStore.getState();
    this.contentLayer.position.set(x, y);
    this.contentLayer.scale.set(scale, scale);
  }
}
