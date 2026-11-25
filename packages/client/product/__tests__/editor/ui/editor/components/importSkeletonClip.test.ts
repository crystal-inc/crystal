import { describe, expect, it } from 'vitest';
import type {
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
} from '@repo/renderer';
import { encodeAnimationClip } from '../../../../../../../renderer/src/render-core/animations/encodeAnimationClip';
import { ANIMATION_MAX_PRIMITIVES } from '../../../../../../../renderer/src/render-core/generated/deltaLayoutV2';
import {
  IMPORT_SKELETON_LOOP_MS,
  IMPORT_SKELETON_TILE_HOLD_MS,
  IMPORT_SKELETON_TILE_IN_MS,
  IMPORT_SKELETON_SCATTER_MS,
  IMPORT_SKELETON_RING_STEP_MS,
  importSkeletonRingSteps,
  IMPORT_SKELETON_TILE_SIZE,
  importSkeletonCatalog,
  importSkeletonClip,
  importSkeletonClipId,
  importSkeletonGrid,
  importSkeletonRing,
  importSkeletonTints,
  tileScatter,
} from '@/features/editor/ui/editor/components/importSkeletonClip';

const LOOP = IMPORT_SKELETON_LOOP_MS;
/** Frames an import holds: pages of every length, definitions beside them. */
const FRAMES = [
  [1440, 900],
  [1440, 3600],
  [1440, 9000],
  [1440, 20000],
  [400, 300],
  [300, 800],
  [2000, 400],
  [120, 80],
] as const;
const clipFor = (w: number, h: number) => {
  const { cols, rows } = importSkeletonGrid(w, h);
  return { cols, rows, clip: importSkeletonClip(cols, rows) };
};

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
/** Times across one steady loop, after the first pass. */
function steadyTimes(clip: CanvasAnimationClip, step = 10): number[] {
  const start = clip.introDurationMs;
  return Array.from({ length: LOOP / step }, (_, i) => start + i * step);
}

describe('import skeleton grid', () => {
  it('gives every frame tiles of a similar, nearly square size', () => {
    for (const [w, h] of FRAMES) {
      const { cols, rows } = importSkeletonGrid(w, h);
      expect(cols * rows).toBeLessThanOrEqual(240);
      const tw = w / cols;
      const th = h / rows;
      expect(tw / th).toBeGreaterThan(0.6);
      expect(tw / th).toBeLessThan(1.6);
      // Frames that fit take the standard size, give or take rounding.
      if (
        w * h <= 240 * IMPORT_SKELETON_TILE_SIZE ** 2 &&
        w >= 200 &&
        h >= 200
      ) {
        expect(tw).toBeGreaterThan(IMPORT_SKELETON_TILE_SIZE * 0.66);
        expect(tw).toBeLessThan(IMPORT_SKELETON_TILE_SIZE * 1.5);
      }
    }
    // A long page needs larger tiles to stay within the clip's limit, but not
    // wildly larger than a screen-sized frame's.
    const page = importSkeletonGrid(1440, 9000);
    expect(1440 / page.cols).toBeLessThan(IMPORT_SKELETON_TILE_SIZE * 1.7);
  });

  it('names a clip by its grid, and builds just the clips asked for', () => {
    const a = importSkeletonClipId(1440, 900);
    const b = importSkeletonClipId(400, 300);
    expect(a).toMatch(/^import-skeleton-\d+x\d+$/);
    const catalog = importSkeletonCatalog([a, b, a]);
    expect(catalog.clips.map((c) => c.id).sort()).toEqual([a, b].sort());
    expect(importSkeletonCatalog([b, a]).sourceFingerprint).toBe(
      catalog.sourceFingerprint,
    );
  });
});

describe('import skeleton tiles', () => {
  it('encode for render-core, within the primitive limit, looping after a first pass', () => {
    for (const [w, h] of FRAMES) {
      const { clip } = clipFor(w, h);
      expect(
        encodeAnimationClip(clip, () => undefined as never).byteLength,
      ).toBeGreaterThan(0);
      expect(clip.primitives.length).toBeLessThanOrEqual(
        ANIMATION_MAX_PRIMITIVES,
      );
      expect(clip.loop).toBe(true);
      expect(clip.durationMs).toBe(LOOP);
      expect(clip.introDurationMs % LOOP).toBe(0);
      for (const tile of clip.primitives) {
        expect(opacityAt(tile, 0)).toBe(0);
        // The steady loop wraps without a jump.
        expect(opacityAt(tile, clip.introDurationMs + LOOP)).toBeCloseTo(
          opacityAt(tile, clip.introDurationMs),
          5,
        );
      }
    }
  });

  it('only fades a tile, never resizes or moves it', () => {
    for (const [w, h] of FRAMES)
      for (const tile of clipFor(w, h).clip.primitives)
        for (const s of tile.samples)
          expect(s.transform).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('starts the next wave from the middle before the last one reaches the edges', () => {
    const { clip, cols, rows } = clipFor(1440, 900);
    const middle =
      clip.primitives[
        Math.floor((rows - 1) / 2) * cols + Math.floor((cols - 1) / 2)
      ]!;
    const corner = clip.primitives[0]!;
    const firstLit = (p: CanvasAnimationPrimitive) =>
      p.samples.find((s) => s.opacity > 0)!.timeMs;
    // The middle lights again (one loop on) before the corner's first turn ends.
    expect(firstLit(middle) + LOOP).toBeLessThan(
      firstLit(corner) +
        IMPORT_SKELETON_TILE_IN_MS +
        IMPORT_SKELETON_TILE_HOLD_MS,
    );
  });

  it('keeps the wave going and never lights most of the frame, or of its edges, at once', () => {
    for (const [w, h] of FRAMES) {
      const { clip, cols, rows } = clipFor(w, h);
      const edge = clip.primitives.filter((_, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        return c === 0 || r === 0 || c === cols - 1 || r === rows - 1;
      });
      for (const t of steadyTimes(clip)) {
        const lit = clip.primitives.filter((p) => opacityAt(p, t) > 0.3);
        // A frame of a handful of tiles may rest between waves.
        if (clip.primitives.length > 8) expect(lit.length).toBeGreaterThan(0);
        const full = (list: readonly CanvasAnimationPrimitive[]) =>
          list.filter((p) => opacityAt(p, t) > 0.9).length / list.length;
        if (clip.primitives.length > 12) {
          expect(full(clip.primitives)).toBeLessThanOrEqual(0.5);
          expect(full(edge)).toBeLessThanOrEqual(0.5);
        }
      }
    }
  });

  it('holds every tile still under reduced motion', () => {
    const { clip } = clipFor(1440, 900);
    expect(clip.reducedMotion.primitives).toHaveLength(clip.primitives.length);
    for (const tile of clip.reducedMotion.primitives)
      expect(tile.samples).toEqual([
        { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 },
      ]);
  });
});

describe('import skeleton rings', () => {
  it('shapes the rings like the frame: the fill meets all four edges together', () => {
    for (const [w, h] of FRAMES) {
      const { cols, rows } = importSkeletonGrid(w, h);
      if (cols < 3 || rows < 3) continue;
      expect(importSkeletonRing(0, 0, cols, rows)).toBe(1);
      expect(importSkeletonRing(cols - 1, rows - 1, cols, rows)).toBe(1);
      const midC = Math.floor((cols - 1) / 2);
      const midR = Math.floor((rows - 1) / 2);
      expect(importSkeletonRing(midC, 0, cols, rows)).toBeGreaterThanOrEqual(
        0.6,
      );
      expect(importSkeletonRing(0, midR, cols, rows)).toBeGreaterThanOrEqual(
        0.6,
      );
      expect(importSkeletonRing(midC, midR, cols, rows)).toBe(0);
    }
  });

  it('starts each ring after the one inside it, its tiles taking turns', () => {
    const { clip, cols, rows } = clipFor(1440, 900);
    const starts = new Set<number>();
    for (let r = 0; r < rows; r += 1)
      for (let c = 0; c < cols; c += 1) {
        const tile = clip.primitives[r * cols + c]!;
        const start = tile.samples.find((s) => s.opacity > 0)!.timeMs;
        const ring = importSkeletonRing(c, r, cols, rows);
        const steps = importSkeletonRingSteps(cols, rows);
        const ringStart = ring * steps * IMPORT_SKELETON_RING_STEP_MS;
        expect(start).toBeGreaterThanOrEqual(ringStart);
        expect(start).toBeLessThanOrEqual(
          ringStart + ring * IMPORT_SKELETON_SCATTER_MS + 100,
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

describe('import skeleton tints', () => {
  it('tones the tiles for a light or a dark canvas', () => {
    expect(importSkeletonTints('#fafafa')).toEqual([0x0f132017]);
    expect(importSkeletonTints('#242424')).toEqual([0xffffff1a]);
  });
});
