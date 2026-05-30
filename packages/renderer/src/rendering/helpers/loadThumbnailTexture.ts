import { Texture } from 'pixi.js';

/**
 * Load an image data URL into a FULLY-DECODED PixiJS Texture.
 *
 * CRITICAL: decode via an `HTMLImageElement` and build the Texture only once the
 * image has loaded, so the returned Texture has real pixel dimensions. A Sprite
 * sized against an UNLOADED texture (0×0) — `sprite.width = w` → `scale = w / 0
 * = Infinity` — produces NaN vertices that corrupt PixiJS's batched geometry,
 * surfacing as `GL_INVALID_OPERATION: glDrawElements: insufficient buffer size`
 * and tearing down the whole canvas batch. Loading first guarantees finite scale.
 *
 * Resolves `null` on empty input or load/decode failure (caller skips the sprite,
 * never sizes one against a bad texture).
 */
export function loadThumbnailTexture(dataUrl: string): Promise<Texture | null> {
  if (!dataUrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        resolve(Texture.from(img));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
