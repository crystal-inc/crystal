import { Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { refreshEffectCacheTexture } from './applyEffects';
import { drawRoundedRect, insetRadii } from './helpers';
import { ImageLoader } from '../traits/ImageLoader';

export class ImageShape extends BaseShape {
  private imageLoader: ImageLoader;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.imageLoader = new ImageLoader(
      this.container,
      this.graphics,
      // Theme — drives the placeholder colour (dark grey on dark, #E8E8E8 on light).
      () => this.context.state.getTheme().theme,
      // onLoaded — the texture (or error state) resolved asynchronously, after
      // onCreate. If this leaf is cached as a texture (it has effects, e.g. a
      // drop shadow), the cache was baked from the PLACEHOLDER before the sprite
      // existed — re-bake it so the loaded photo actually shows. No-op when the
      // container isn't cached. Then wake the render-on-demand loop to paint.
      () => {
        refreshEffectCacheTexture(this.container, this.node, this.context.app?.renderer);
        this.context.requestRender();
      },
    );
  }

  protected onCreate(): void {
    this.imageLoader.drawPlaceholder(this.node);
    const src = this.node.components.image?.src;
    if (src) {
      this.imageLoader.loadTexture(this.node, src);
    }
  }

  protected onUpdate(): void {
    this.imageLoader.update(this.node, () => {
      this.graphics.clear();
      this.drawFills();
      this.drawStrokes();
    });
  }

  protected onDestroy(): void {
    this.imageLoader.destroy();
  }

  protected drawShape(g: Graphics, inset = 0): void {
    const { width, height } = this.node.components.transform;
    const cr = this.node.components.cornerRadius?.cornerRadius ?? 0;
    const cs = this.node.components.cornerSmoothing?.cornerSmoothing ?? 0;
    if (inset === 0) {
      drawRoundedRect(g, 0, 0, width, height, cr, cs);
    } else {
      drawRoundedRect(
        g,
        inset,
        inset,
        width - inset * 2,
        height - inset * 2,
        insetRadii(cr, inset),
        cs,
      );
    }
  }
}
