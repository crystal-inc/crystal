import { Sprite, Texture } from 'pixi.js';

/** Build a PixiJS Sprite from an image data URL (e.g. a captured thumbnail).
 *  Returns null on empty input or if texture creation throws — callers skip
 *  the sprite rather than crash the render loop. */
export function spriteFromDataUrl(dataUrl: string): Sprite | null {
  if (!dataUrl) return null;
  try {
    return new Sprite(Texture.from(dataUrl));
  } catch {
    return null;
  }
}
