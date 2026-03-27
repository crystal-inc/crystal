import type { AngularGradientPaint, DiamondGradientPaint } from '@repo/engine';
import { sampleGradient } from '@repo/engine';

type CacheablePaint = AngularGradientPaint | DiamondGradientPaint;

const MAX_PATTERN_SIZE = 256;

export class GradientPatternCache {
  private cache = new Map<string, CanvasPattern | null>();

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
    ctx2d: CanvasRenderingContext2D,
  ): CanvasPattern | null {
    const key = this.getCacheKey(paint, width, height);
    if (this.cache.has(key)) return this.cache.get(key)!;
    const pattern = this.renderPattern(paint, width, height, ctx2d);
    this.cache.set(key, pattern);
    return pattern;
  }

  private renderPattern(
    paint: CacheablePaint,
    width: number,
    height: number,
    ctx2d: CanvasRenderingContext2D,
  ): CanvasPattern | null {
    const w = Math.min(Math.ceil(width), MAX_PATTERN_SIZE);
    const h = Math.min(Math.ceil(height), MAX_PATTERN_SIZE);

    const offscreen = document.createElement('canvas');
    offscreen.width = w;
    offscreen.height = h;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return null;

    const imageData = offCtx.createImageData(w, h);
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
          t = ((angle - offsetAngle + 3 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI);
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

    offCtx.putImageData(imageData, 0, 0);
    return ctx2d.createPattern(offscreen, 'no-repeat');
  }

  clear(): void {
    this.cache.clear();
  }

  invalidate(key: string): void {
    this.cache.delete(key);
  }
}
