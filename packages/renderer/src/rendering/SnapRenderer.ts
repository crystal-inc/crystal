// packages/renderer/src/rendering/SnapRenderer.ts
import { Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { SnapLine } from '@repo/engine/snapping';
import { SNAP_GUIDE_COLOR, SNAP_GUIDE_WIDTH } from '../config';

export class SnapRenderer extends BaseRenderer {
  readonly name = 'snap';
  private graphics: Graphics | null = null;
  private guides: SnapLine[] = [];

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.ui.addChild(this.graphics);
  }

  shouldUpdate(_dirty: DirtyFlags): boolean {
    // Updated on demand via setGuides()
    return false;
  }

  update(_dirty: DirtyFlags): void {
    this.draw();
  }

  setGuides(guides: SnapLine[]): void {
    this.guides = guides;
    this.draw();
    this.context.requestRender();
  }

  clearGuides(): void {
    this.guides = [];
    this.draw();
    this.context.requestRender();
  }

  /**
   * The current snap guides — the single source the v2 chrome pass reads to
   * feed `ChromeStateBuilder.snapLines`. The live PixiJS draw above and the
   * engine-drawn chrome both project these SAME world-space guides (dual-feed,
   * mirroring 7a.4's marquee/snap). At the flip the chrome frame loop pulls
   * this each frame; until then the spike/golden exercise the chrome path with
   * the same `SnapLine[]` shape.
   */
  getGuides(): readonly SnapLine[] {
    return this.guides;
  }

  private draw(): void {
    if (!this.graphics) return;
    this.graphics.clear();
    if (this.guides.length === 0) return;

    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();

    this.graphics.setStrokeStyle({ width: SNAP_GUIDE_WIDTH, color: SNAP_GUIDE_COLOR });

    for (const guide of this.guides) {
      const screenValue =
        guide.axis === 'x'
          ? guide.value * scale + vpX
          : guide.value * scale + vpY;

      if (guide.axis === 'x') {
        this.graphics.moveTo(screenValue, 0);
        this.graphics.lineTo(screenValue, this.context.app.canvas.height);
      } else {
        this.graphics.moveTo(0, screenValue);
        this.graphics.lineTo(this.context.app.canvas.width, screenValue);
      }
      this.graphics.stroke();
    }
  }

  destroy(): void {
    this.graphics?.destroy();
  }
}
