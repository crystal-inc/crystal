import { describe, expect, it } from 'vitest';
import type { CanvasAnimationPrimitive } from '@repo/renderer';
import { encodeAnimationClip } from '../../../../../../../renderer/src/render-core/animations/encodeAnimationClip';
import { ANIMATION_MAX_PRIMITIVES } from '../../../../../../../renderer/src/render-core/generated/deltaLayoutV2';
import {
  IMPORT_SKELETON_FADE_MS,
  IMPORT_SKELETON_LOOP_MS,
  importSkeletonCatalog,
  importSkeletonClipId,
  importSkeletonGrid,
  importSkeletonPulse,
  importSkeletonTints,
} from '@/features/editor/ui/editor/components/importSkeletonClip';

const LOOP = IMPORT_SKELETON_LOOP_MS;

/** A primitive's opacity at `timeMs`, as render-core interpolates it. */
function opacityAt(p: CanvasAnimationPrimitive, timeMs: number): number {
  const s = p.samples;
  if (timeMs <= s[0]!.timeMs) return s[0]!.opacity;
  for (let i = 1; i < s.length; i += 1) {
    const a = s[i - 1]!;
    const b = s[i]!;
    if (timeMs <= b.timeMs)
      return (
        a.opacity +
        ((b.opacity - a.opacity) * (timeMs - a.timeMs)) /
          (b.timeMs - a.timeMs || 1)
      );
  }
  return s.at(-1)!.opacity;
}

describe('import skeleton wave', () => {
  it('encodes for render-core: a ground and tiles, within the primitive limit', () => {
    for (const clip of importSkeletonCatalog.clips) {
      expect(
        encodeAnimationClip(clip, () => undefined as never).byteLength,
      ).toBeGreaterThan(0);
      expect(clip.primitives.length).toBeLessThanOrEqual(
        ANIMATION_MAX_PRIMITIVES,
      );
      expect(clip.primitives[0]!.tintSlot).toBe(1);
      expect(clip.primitives.slice(1).every((p) => p.tintSlot === 0)).toBe(
        true,
      );
      expect(clip.loop).toBe(true);
      expect(clip.durationMs).toBe(LOOP);
      expect(clip.introDurationMs).toBe(LOOP);
    }
  });

  it('lays roughly square tiles out for any frame proportion', () => {
    for (const aspect of [0.25, 0.5, 1, 2, 4, 8, 16]) {
      const { cols, rows } = importSkeletonGrid(aspect);
      expect(cols * rows).toBeLessThanOrEqual(240);
      const tileAspect = (aspect * cols) / rows;
      expect(tileAspect).toBeGreaterThan(0.5);
      expect(tileAspect).toBeLessThan(2);
    }
  });

  it('pulses each tile like the agent loader: up, an afterglow, then dark', () => {
    expect(importSkeletonPulse(0)).toBe(0);
    expect(importSkeletonPulse(0.35)).toBeCloseTo(0.9);
    expect(importSkeletonPulse(0.55)).toBeCloseTo(0.35);
    expect(importSkeletonPulse(0.75)).toBeCloseTo(0);
    expect(importSkeletonPulse(0.9)).toBe(0);
  });

  it('never holds the frame full: some tiles light while others dim', () => {
    for (const clip of importSkeletonCatalog.clips) {
      const tiles = clip.primitives.slice(1);
      for (let t = LOOP; t <= 2 * LOOP; t += LOOP / 24) {
        const lit = tiles.filter((p) => opacityAt(p, t) > 0.3).length;
        const dark = tiles.filter((p) => opacityAt(p, t) < 0.05).length;
        expect(lit).toBeGreaterThan(0);
        expect(dark).toBeGreaterThan(0);
        expect(lit).toBeLessThan(tiles.length * 0.6);
      }
    }
  });

  it('crosses left to right, the middle rows leading', () => {
    const clip = importSkeletonCatalog.clips[2]!;
    const { cols, rows } = importSkeletonGrid(1);
    const tiles = clip.primitives.slice(1);
    const peak = (p: CanvasAnimationPrimitive) =>
      p.samples.reduce((a, b) => (b.opacity > a.opacity ? b : a)).timeMs;
    const at = (r: number, c: number) => tiles[r * cols + c]!;
    const mid = Math.floor(rows / 2);
    expect(peak(at(mid, 0))).toBeLessThan(peak(at(mid, cols - 1)));
    expect(peak(at(mid, 0))).toBeLessThan(peak(at(0, 0)));
  });

  it('starts dark, fades its ground in, and loops without a jump', () => {
    for (const clip of importSkeletonCatalog.clips) {
      const [ground, ...tiles] = clip.primitives;
      expect(opacityAt(ground!, 0)).toBe(0);
      expect(opacityAt(ground!, IMPORT_SKELETON_FADE_MS)).toBe(1);
      for (const tile of tiles) {
        expect(opacityAt(tile, 0)).toBe(0);
        expect(opacityAt(tile, 2 * LOOP)).toBeCloseTo(opacityAt(tile, LOOP), 5);
        tile.samples.forEach((s, i) =>
          expect(s.timeMs).toBeGreaterThanOrEqual(
            tile.samples[i - 1]?.timeMs ?? 0,
          ),
        );
      }
    }
  });

  it('rests under reduced motion: the ground and every tile dim and still', () => {
    for (const clip of importSkeletonCatalog.clips) {
      const [ground, ...tiles] = clip.reducedMotion.primitives;
      expect(ground!.samples).toEqual([
        { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 },
      ]);
      expect(tiles).toHaveLength(clip.primitives.length - 1);
      for (const tile of tiles)
        expect(tile.samples).toEqual([
          { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 0.4 },
        ]);
    }
  });

  it('plays the clip nearest the frame proportions', () => {
    expect(importSkeletonClipId(1440, 3600)).toBe('import-skeleton-3');
    expect(importSkeletonClipId(400, 100)).toBe('import-skeleton-0');
    expect(importSkeletonClipId(0, 0)).toBe('import-skeleton-2');
  });

  it('tones the tiles and the ground for a light or a dark canvas', () => {
    expect(importSkeletonTints('#fafafa')).toEqual([0x0f13201c, 0x0f13200b]);
    expect(importSkeletonTints('#242424')).toEqual([0xffffff1f, 0xffffff0b]);
  });
});
