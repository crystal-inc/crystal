import { Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import { BaseRenderer } from './RenderingLayer';

const PREVIEW_COLOR = 0x0d99ff;

export interface PencilPreviewState {
  rawPoints: [number, number][];
  parentOffset: { x: number; y: number };
}

export class PencilPreviewRenderer extends BaseRenderer {
  readonly name = 'pencil-preview';
  private graphics!: Graphics;
  private state: PencilPreviewState | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.ui.addChild(this.graphics);
  }

  /** Called directly by PencilCreationHandler */
  setPreview(state: PencilPreviewState | null): void {
    this.state = state;
    this.draw();
    this.context.requestRender();
  }

  shouldUpdate(_dirty: DirtyFlags): boolean {
    return false;
  }

  update(_dirty: DirtyFlags): void {}

  private draw(): void {
    this.graphics.clear();
    if (!this.state || this.state.rawPoints.length < 2) return;

    const viewport = this.context.state.getViewport();
    const { rawPoints, parentOffset } = this.state;

    const toScreenX = (x: number) => (x + parentOffset.x) * viewport.scale + viewport.x;
    const toScreenY = (y: number) => (y + parentOffset.y) * viewport.scale + viewport.y;

    const first = rawPoints[0]!;
    this.graphics.moveTo(toScreenX(first[0]), toScreenY(first[1]));

    for (let i = 1; i < rawPoints.length; i++) {
      const pt = rawPoints[i]!;
      this.graphics.lineTo(toScreenX(pt[0]), toScreenY(pt[1]));
    }

    this.graphics.stroke({ color: PREVIEW_COLOR, width: 1.5 });
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
