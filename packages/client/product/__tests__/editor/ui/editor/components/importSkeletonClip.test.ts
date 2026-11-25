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
  IMPORT_SKELETON_SCATTER_MS,
  IMPORT_SKELETON_SPREAD_MS,
  tileScatter,
  importSkeletonRing,
  importSkeletonClipIndex,
  importSkeletonClipAspect,
  IMPORT_SKELETON_ASPECT_STEP,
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
    for (const aspect of [0.2, 0.3, 0.625, 1, 1.7, 2.5, 4, 6, 10, 20]) {
      const { cols, rows } = importSkeletonGrid(aspect);
      expect(cols * rows).toBeLessThanOrEqual(200);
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

  it('plays a clip drawn for nearly the frame proportion', () => {
    for (const [w, h] of [
      [1440, 900],
      [1440, 3600],
      [400, 100],
      [1440, 12000],
      [0, 0],
    ] as const) {
      const index = importSkeletonClipIndex(w, h);
      expect(importSkeletonClipId(w, h)).toBe(`import-skeleton-${index}`);
      const want = w > 0 ? h / w : 1;
      const got = importSkeletonClipAspect(index);
      expect(Math.abs(Math.log(got / want))).toBeLessThanOrEqual(
        Math.log(IMPORT_SKELETON_ASPECT_STEP) / 2 + 1e-9,
      );
    }
  });

  it('tones the tiles for a light or a dark canvas', () => {
    expect(importSkeletonTints('#fafafa')).toEqual([0x0f132017]);
    expect(importSkeletonTints('#242424')).toEqual([0xffffff1a]);
  });
});

describe('import skeleton rings', () => {
  it('shapes the rings like the frame: the fill meets all four edges together', () => {
    for (const aspect of [0.3, 0.625, 1, 2.5, 6]) {
      const { cols, rows } = importSkeletonGrid(aspect);
      expect(importSkeletonRing(0, 0, cols, rows)).toBe(1);
      expect(importSkeletonRing(cols - 1, rows - 1, cols, rows)).toBe(1);
      const midC = Math.floor((cols - 1) / 2);
      const midR = Math.floor((rows - 1) / 2);
      // The middle of each edge is reached with the corners.
      if (rows > 2)
        expect(importSkeletonRing(midC, 0, cols, rows)).toBeGreaterThanOrEqual(
          0.75,
        );
      if (cols > 2)
        expect(importSkeletonRing(0, midR, cols, rows)).toBeGreaterThanOrEqual(
          0.75,
        );
      expect(importSkeletonRing(midC, midR, cols, rows)).toBeLessThan(0.5);
    }
  });

  it('starts each ring after the one inside it, its tiles scattered a little', () => {
    const index = importSkeletonClipIndex(1440, 900);
    const clip = importSkeletonCatalog.clips[index]!;
    const { cols, rows } = importSkeletonGrid(importSkeletonClipAspect(index));
    const starts = new Set<number>();
    for (let r = 0; r < rows; r += 1)
      for (let c = 0; c < cols; c += 1) {
        const tile = clip.primitives[r * cols + c]!;
        const start = tile.samples.find((s) => s.opacity > 0)!.timeMs;
        const ring = importSkeletonRing(c, r, cols, rows);
        expect(start).toBeGreaterThan(ring * IMPORT_SKELETON_SPREAD_MS);
        expect(start).toBeLessThanOrEqual(
          ring * IMPORT_SKELETON_SPREAD_MS + IMPORT_SKELETON_SCATTER_MS + 100,
        );
        starts.add(Math.round(start));
      }
    expect(starts.size).toBeGreaterThan(cols * rows * 0.4);
  });

  it('scatters the same way every time', () => {
    expect(tileScatter(2, 3)).toBe(tileScatter(2, 3));
    expect(tileScatter(2, 3)).not.toBe(tileScatter(3, 2));
  });
});

describe('import skeleton tiles in place', () => {
  it('never changes a tile size or position, only its opacity', () => {
    for (const clip of importSkeletonCatalog.clips)
      for (const tile of clip.primitives)
        for (const s of tile.samples)
          expect(s.transform).toEqual([1, 0, 0, 1, 0, 0]);
  });
});

describe('import skeleton like the agent loader', () => {
  it('never lights most of the frame at once', () => {
    for (const clip of importSkeletonCatalog.clips) {
      const loop = clip.durationMs;
      for (let t = loop; t < 2 * loop; t += 10) {
        const lit = clip.primitives.filter((p) => opacityAt(p, t) > 0.9).length;
        expect(lit / clip.primitives.length).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('never lights most of the edge tiles at once', () => {
    for (const [index, clip] of importSkeletonCatalog.clips.entries()) {
      const { cols, rows } = importSkeletonGrid(
        importSkeletonClipAspect(index),
      );
      const edge = clip.primitives.filter((_, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        return c === 0 || r === 0 || c === cols - 1 || r === rows - 1;
      });
      const loop = clip.durationMs;
      let most = 0;
      for (let t = loop; t < 2 * loop; t += 10)
        most = Math.max(
          most,
          edge.filter((p) => opacityAt(p, t) > 0.9).length / edge.length,
        );
      expect(most).toBeLessThanOrEqual(0.5);
    }
  });
});
