import { Assets, Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { drawRoundedRect } from '../shapes/helpers';

type LoadingState = 'loading' | 'loaded' | 'error' | undefined;

/**
 * Absolutize an image src before handing it to PixiJS Assets. PixiJS's
 * `path.toAbsolute` drops the URL authority on non-http(s) origins (the Tauri
 * `tauri://localhost` scheme), mangling a root-relative src into a wrong host.
 * Today srcs are blob:/data:/https: (already absolute — `new URL` passes them
 * through unchanged), but a future root-relative image path would silently
 * resolve to index.html without this guard. Same pattern as
 * loadStaticMsdfAtlas. MUST be applied to every Assets.load AND Assets.unload
 * call (the Assets cache is keyed by the exact string), while `loadedSrc`
 * keeps the RAW src for comparisons against the node's image component.
 */
function absolutizeSrc(src: string): string {
  return typeof document !== 'undefined' ? new URL(src, document.baseURI).href : src;
}

/**
 * Trait that handles async texture loading, sprite creation, and fit modes
 * for image nodes.
 */
export class ImageLoader {
  private sprite: Sprite | null = null;
  private mask: Graphics | null = null;
  private loadedSrc: string | undefined = undefined;
  private loadingState: LoadingState = undefined;
  private destroyed = false;
  private readonly container: Container;
  private readonly graphics: Graphics;
  private readonly requestRender: () => void;

  constructor(container: Container, graphics: Graphics, requestRender: () => void) {
    this.container = container;
    this.graphics = graphics;
    this.requestRender = requestRender;
  }

  /**
   * Draw a placeholder graphic while the image is loading or missing.
   */
  drawPlaceholder(node: BaseNode): void {
    this.graphics.clear();
    const { width, height } = node.components.transform;
    const cr = node.components.cornerRadius?.cornerRadius ?? 0;

    drawRoundedRect(this.graphics, 0, 0, width, height, cr, 0);
    this.graphics.fill({ color: '#E8E8E8' });

    const cx = width / 2;
    const cy = height / 2;
    const iconSize = Math.min(width, height) * 0.25;

    if (iconSize > 4) {
      this.graphics.rect(cx - iconSize, cy - iconSize * 0.75, iconSize * 2, iconSize * 1.5);
      this.graphics.stroke({ color: '#AAAAAA', width: 1.5 });

      this.graphics.moveTo(cx - iconSize * 0.6, cy + iconSize * 0.4);
      this.graphics.lineTo(cx - iconSize * 0.1, cy - iconSize * 0.1);
      this.graphics.lineTo(cx + iconSize * 0.3, cy + iconSize * 0.1);
      this.graphics.lineTo(cx + iconSize * 0.6, cy - iconSize * 0.2);
      this.graphics.lineTo(cx + iconSize * 0.6, cy + iconSize * 0.4);
      this.graphics.lineTo(cx - iconSize * 0.6, cy + iconSize * 0.4);
      this.graphics.fill({ color: '#CCCCCC' });

      this.graphics.circle(cx - iconSize * 0.3, cy - iconSize * 0.25, iconSize * 0.15);
      this.graphics.fill({ color: '#CCCCCC' });
    }
  }

  /**
   * Load a texture from the given src and render it into the container.
   * Shows a placeholder while loading, and an error state if it fails.
   */
  loadTexture(node: BaseNode, src: string): void {
    this.loadingState = 'loading';
    this.loadedSrc = src;

    this.graphics.clear();
    const { width, height } = node.components.transform;
    const cr = node.components.cornerRadius?.cornerRadius ?? 0;
    drawRoundedRect(this.graphics, 0, 0, width, height, cr, 0);
    this.graphics.fill({ color: '#E8E8E8' });
    this.graphics.visible = true;

    Assets.load(absolutizeSrc(src))
      .then((texture: Texture) => {
        // If destroyed while loading, don't touch Assets — another loader
        // instance (e.g. after React Strict Mode remount) may still use it.
        if (this.destroyed) return;
        if (this.loadedSrc !== src) {
          Assets.unload(absolutizeSrc(src));
          return;
        }

        this.loadingState = 'loaded';

        if (this.sprite) {
          this.sprite.destroy();
        }

        const sprite = new Sprite(texture);
        fitSprite(sprite, node);
        this.container.addChild(sprite);
        this.sprite = sprite;

        this.drawFillsAndStrokes(node);
        this.updateMask(node);

        // The texture resolved asynchronously, outside the rAF loop — which is
        // render-on-demand and may have gone to sleep since the placeholder was
        // drawn. Wake it so the newly-added sprite actually paints (otherwise
        // the image stays a blank placeholder until the next unrelated change).
        this.requestRender();
      })
      .catch(() => {
        if (this.destroyed) return;
        if (this.loadedSrc !== src) return;
        this.loadingState = 'error';

        this.graphics.clear();
        const { width, height } = node.components.transform;
        const cr = node.components.cornerRadius?.cornerRadius ?? 0;
        drawRoundedRect(this.graphics, 0, 0, width, height, cr, 0);
        this.graphics.fill({ color: '#E8E8E8' });

        const cx = width / 2;
        const cy = height / 2;
        const s = Math.min(width, height) * 0.15;
        if (s > 2) {
          this.graphics.moveTo(cx - s, cy - s);
          this.graphics.lineTo(cx + s, cy + s);
          this.graphics.moveTo(cx + s, cy - s);
          this.graphics.lineTo(cx - s, cy + s);
          this.graphics.stroke({ color: '#AAAAAA', width: 2 });
        }
        this.graphics.visible = true;
        // Same as the success path: the error state was drawn from an async
        // callback, so wake the render-on-demand loop to paint it.
        this.requestRender();
      });
  }

  /**
   * Update the image for a given node. Handles src changes, sprite refitting,
   * and clearing sprites when src is removed.
   */
  update(node: BaseNode, drawFillsAndStrokes: (node: BaseNode) => void): void {
    this._drawFillsAndStrokes = drawFillsAndStrokes;
    const src = node.components.image!.src;

    if (src && src !== this.loadedSrc) {
      if (this.loadedSrc && this.loadingState === 'loaded') {
        Assets.unload(absolutizeSrc(this.loadedSrc));
      }
      if (this.sprite) {
        this.sprite.destroy();
        this.sprite = null;
      }
      this.drawPlaceholder(node);
      this.graphics.visible = true;
      this.loadTexture(node, src);
    } else if (!src) {
      if (this.sprite) {
        this.sprite.destroy();
        this.sprite = null;
        this.loadedSrc = undefined;
        this.loadingState = undefined;
      }
      this.drawPlaceholder(node);
      this.graphics.visible = true;
    } else if (this.loadingState === 'loaded' && this.sprite) {
      fitSprite(this.sprite, node);
      drawFillsAndStrokes(node);
      this.updateMask(node);
    } else if (this.loadingState !== 'loading') {
      this.drawPlaceholder(node);
    }
  }

  private _drawFillsAndStrokes: ((node: BaseNode) => void) | null = null;

  private drawFillsAndStrokes(node: BaseNode): void {
    if (this._drawFillsAndStrokes) {
      this._drawFillsAndStrokes(node);
    }
  }

  private needsMask(node: BaseNode): boolean {
    const cr = node.components.cornerRadius?.cornerRadius ?? 0;
    const hasRadius = Array.isArray(cr) ? cr.some((r) => r > 0) : cr > 0;
    return hasRadius || node.components.image!.fit === 'cover';
  }

  private updateMask(node: BaseNode): void {
    if (!this.needsMask(node)) {
      if (this.mask) {
        this.container.mask = null;
        this.mask.destroy();
        this.mask = null;
      }
      return;
    }

    if (!this.mask) {
      this.mask = new Graphics();
      this.container.addChild(this.mask);
    }

    const { width, height } = node.components.transform;
    const cr = node.components.cornerRadius?.cornerRadius ?? 0;
    this.mask.clear();
    drawRoundedRect(this.mask, 0, 0, width, height, cr, 0);
    this.mask.fill({ color: 0xffffff });
    this.container.mask = this.mask;
  }

  /**
   * Unload the texture and clean up resources.
   */
  destroy(): void {
    this.destroyed = true;
    const src = this.loadedSrc;
    this.loadedSrc = undefined;
    if (src && this.loadingState === 'loaded') {
      Assets.unload(absolutizeSrc(src));
    }
    if (this.sprite) {
      this.sprite.destroy();
      this.sprite = null;
    }
    if (this.mask) {
      this.mask.destroy();
      this.mask = null;
    }
  }
}

function fitSprite(sprite: Sprite, node: BaseNode): void {
  const { width, height } = node.components.transform;
  const fit = node.components.image!.fit;
  const texW = sprite.texture.width;
  const texH = sprite.texture.height;

  if (fit === 'fill') {
    sprite.width = width;
    sprite.height = height;
    sprite.position.set(0, 0);
  } else if (fit === 'contain') {
    const scale = Math.min(width / texW, height / texH);
    sprite.width = texW * scale;
    sprite.height = texH * scale;
    sprite.position.set((width - sprite.width) / 2, (height - sprite.height) / 2);
  } else if (fit === 'cover') {
    const scale = Math.max(width / texW, height / texH);
    sprite.width = texW * scale;
    sprite.height = texH * scale;
    sprite.position.set((width - sprite.width) / 2, (height - sprite.height) / 2);
  }
}
