import { Texture } from 'pixi.js';
import type { AngularGradientPaint, DiamondGradientPaint } from '@repo/engine';
import { sampleGradient } from '@repo/engine';

export type CacheablePaint = AngularGradientPaint | DiamondGradientPaint;

const MAX_PATTERN_SIZE = 1024;

export class GradientPatternCache {
  private cache = new Map<string, Texture>();

  get size(): number {
    return this.cache.size;
  }

  getCacheKey(paint: CacheablePaint, width: number, height: number): string {
    const w = Math.min(Math.ceil(width), MAX_PATTERN_SIZE);
    const h = Math.min(Math.ceil(height), MAX_PATTERN_SIZE);
    const stopsKey = paint.stops
      .map((s) => `${s.position}:${s.color.r}:${s.color.g}:${s.color.b}:${s.color.a}`)
      .join('|');
    const centerKey = `${paint.center.x}:${paint.center.y}`;
    const extraKey =
      paint.type === 'angular-gradient'
        ? `a:${paint.angle}`
        : `r:${(paint as DiamondGradientPaint).radius.x}:${(paint as DiamondGradientPaint).radius.y}`;
    return `${paint.type}:${w}:${h}:${centerKey}:${extraKey}:${stopsKey}`;
  }

  getOrCreate(
    paint: CacheablePaint,
    width: number,
    height: number,
  ): Texture | null {
    const key = this.getCacheKey(paint, width, height);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const texture = this.renderTexture(paint, width, height);
    if (texture) this.cache.set(key, texture);
    return texture;
  }

  private renderTexture(
    paint: CacheablePaint,
    width: number,
    height: number,
  ): Texture | null {
    const w = Math.min(Math.ceil(width), MAX_PATTERN_SIZE);
    const h = Math.min(Math.ceil(height), MAX_PATTERN_SIZE);

    const offscreen = document.createElement('canvas');
    offscreen.width = w;
    offscreen.height = h;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;

    const imageData = ctx.createImageData(w, h);
    const data = imageData.data;
    const cx = paint.center.x * w;
    const cy = paint.center.y * h;
    const sortedStops = [...paint.stops].sort((a, b) => a.position - b.position);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let t: number;
        if (paint.type === 'angular-gradient') {
          const angle = Math.atan2(y - cy, x - cx);
          const offsetAngle = (paint.angle * Math.PI) / 180;
          // Start from top (12 o'clock), sweep clockwise — matches Figma behavior
          t = ((angle - offsetAngle + Math.PI * 0.5 + 4 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI);
        } else {
          const rx = (paint as DiamondGradientPaint).radius.x * w || 1;
          const ry = (paint as DiamondGradientPaint).radius.y * h || 1;
          const dx = Math.abs(x - cx) / rx;
          const dy = Math.abs(y - cy) / ry;
          t = dx + dy;
        }

        const color = sampleGradient(sortedStops, t);
        const i = (y * w + x) * 4;
        data[i] = Math.round(color.r * 255);
        data[i + 1] = Math.round(color.g * 255);
        data[i + 2] = Math.round(color.b * 255);
        data[i + 3] = Math.round(color.a * 255);
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return Texture.from(offscreen);
  }

  clear(): void {
    for (const texture of this.cache.values()) {
      texture.destroy(true);
    }
    this.cache.clear();
  }

  invalidate(key: string): void {
    const texture = this.cache.get(key);
    if (texture) {
      texture.destroy(true);
      this.cache.delete(key);
    }
  }
}
