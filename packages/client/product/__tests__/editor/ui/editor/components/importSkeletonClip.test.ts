import { describe, expect, it } from 'vitest';
import type { CanvasAnimationPrimitive } from '@repo/renderer';
import { encodeAnimationClip } from '../../../../../../../renderer/src/render-core/animations/encodeAnimationClip';
import { ANIMATION_MAX_PRIMITIVES } from '../../../../../../../renderer/src/render-core/generated/deltaLayoutV2';
import {
  IMPORT_SKELETON_LOOP_MS,
  importSkeletonCatalog,
  importSkeletonClipId,
  importSkeletonGrid,
  importSkeletonTints,
} from '@/features/editor/ui/editor/components/importSkeletonClip';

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

const centre = (p: CanvasAnimationPrimitive) => [
  p.bounds[0] + p.bounds[2] / 2,
  p.bounds[1] + p.bounds[3] / 2,
];

describe('import skeleton tiles', () => {
  it('encode for render-core, as tiles only, within its primitive limit', () => {
    for (const clip of importSkeletonCatalog.clips) {
      expect(
        encodeAnimationClip(clip, () => undefined as never).byteLength,
      ).toBeGreaterThan(0);
      expect(clip.primitives.length).toBeLessThanOrEqual(
        ANIMATION_MAX_PRIMITIVES,
      );
      expect(new Set(clip.primitives.map((p) => p.kind))).toEqual(
        new Set(['roundedRect']),
      );
      expect(clip.loop).toBe(true);
      expect(clip.introDurationMs).toBe(IMPORT_SKELETON_LOOP_MS);
      expect(clip.durationMs).toBe(IMPORT_SKELETON_LOOP_MS);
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

  it('starts empty and fills from the middle out', () => {
    const clip = importSkeletonCatalog.clips[2]!;
    for (const tile of clip.primitives) expect(opacityAt(tile, 0)).toBe(0);
    const byDistance = [...clip.primitives].sort((a, b) => {
      const [ax, ay] = centre(a);
      const [bx, by] = centre(b);
      return Math.hypot(ax - 50, ay - 50) - Math.hypot(bx - 50, by - 50);
    });
    const firstFull = (p: CanvasAnimationPrimitive) =>
      p.samples.find((s) => s.opacity === 1)!.timeMs;
    expect(firstFull(byDistance[0]!)).toBeLessThan(
      firstFull(byDistance.at(-1)!),
    );
  });

  it('never holds the frame full: the middle fades as the edges fill, and fills again as they fade', () => {
    for (const clip of importSkeletonCatalog.clips) {
      let full = 0;
      let steps = 0;
      for (
        let t = IMPORT_SKELETON_LOOP_MS;
        t < 2 * IMPORT_SKELETON_LOOP_MS;
        t += 20
      ) {
        steps += 1;
        const lit = clip.primitives.filter((p) => opacityAt(p, t) > 0.3).length;
        expect(lit).toBeGreaterThan(0);
        if (clip.primitives.every((p) => opacityAt(p, t) > 0.95)) full += 1;
      }
      expect(full / steps).toBeLessThan(0.1);
    }
  });

  it('loops without a jump: the loop ends where it begins', () => {
    for (const clip of importSkeletonCatalog.clips)
      for (const tile of clip.primitives) {
        const loopStart = opacityAt(tile, IMPORT_SKELETON_LOOP_MS);
        const loopEnd = opacityAt(tile, 2 * IMPORT_SKELETON_LOOP_MS);
        expect(loopEnd).toBeCloseTo(loopStart, 5);
        tile.samples.forEach((s, i) =>
          expect(s.timeMs).toBeGreaterThanOrEqual(
            tile.samples[i - 1]?.timeMs ?? 0,
          ),
        );
      }
  });

  it('holds every tile still under reduced motion', () => {
    for (const clip of importSkeletonCatalog.clips) {
      expect(clip.reducedMotion.primitives).toHaveLength(
        clip.primitives.length,
      );
      for (const tile of clip.reducedMotion.primitives)
        expect(tile.samples).toEqual([
          { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 },
        ]);
    }
  });

  it('plays the clip nearest the frame proportions', () => {
    expect(importSkeletonClipId(1440, 3600)).toBe('import-skeleton-3');
    expect(importSkeletonClipId(400, 100)).toBe('import-skeleton-0');
    expect(importSkeletonClipId(0, 0)).toBe('import-skeleton-2');
  });

  it('tones the tiles for a light or a dark canvas', () => {
    expect(importSkeletonTints('#fafafa')).toEqual([0x0f132017]);
    expect(importSkeletonTints('#242424')).toEqual([0xffffff1a]);
  });
});

describe('import skeleton rings', () => {
  it('lights mirrored tiles together, the middle first, as the agent loader moves in rows', () => {
    for (const [index, aspect] of [0.25, 0.5, 1, 2, 4, 8, 16].entries()) {
      const clip = importSkeletonCatalog.clips[index]!;
      const { cols, rows } = importSkeletonGrid(aspect);
      const at = (r: number, c: number) => clip.primitives[r * cols + c]!;
      const firstLit = (p: CanvasAnimationPrimitive) =>
        p.samples.find((s) => s.opacity > 0)!.timeMs;
      for (let r = 0; r < rows; r += 1)
        for (let c = 0; c < cols; c += 1) {
          const mirror = at(rows - 1 - r, cols - 1 - c);
          expect(firstLit(mirror)).toBe(firstLit(at(r, c)));
        }
      const mid = at(Math.floor((rows - 1) / 2), Math.floor((cols - 1) / 2));
      expect(firstLit(mid)).toBeLessThanOrEqual(firstLit(at(0, 0)));
    }
  });
});
