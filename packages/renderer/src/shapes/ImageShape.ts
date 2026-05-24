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
    this.imageLoader = new ImageLoader(this.container, this.graphics, () => {
      // The texture (or error state) resolved asynchronously, after onCreate.
      // If this leaf is cached as a texture (it has effects, e.g. a drop
      // shadow), the cache was baked from the PLACEHOLDER before the sprite
      // existed — re-bake it so the loaded photo actually shows. This is the
      // race behind "images sometimes render, sometimes not": whether the
      // texture arrived before or after cacheAsTexture ran. No-op when the
      // container isn't cached. Then wake the render-on-demand loop to paint.
      refreshEffectCacheTexture(this.container);
      this.context.requestRender();
    });
  }

  protected onCreate(): void {
    this.imageLoader.drawPlaceholder(this.node);
    const src = this.node.components.image?.src;
    if (src) {
      this.imageLoader.loadTexture(this.node, src);
    }
  }

  protected onUpdate(): void {
    this.imageLoader.update(this.node, (n) => {
      this.graphics.clear();
      this.drawFills();
      this.drawStrokes();
      void n; // node reference used by drawFills/drawStrokes via this.node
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
