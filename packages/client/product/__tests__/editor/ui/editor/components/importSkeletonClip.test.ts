import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { CanvasAnimationPrimitive } from '@repo/renderer';
import { encodeAnimationClip } from '../../../../../../../renderer/src/render-core/animations/encodeAnimationClip';
import {
  IMPORT_SKELETON_FADE_MS,
  IMPORT_SKELETON_PAUSE_MS,
  IMPORT_SKELETON_SWEEP_MS,
  importSkeletonCatalog,
  importSkeletonClipId,
  importSkeletonTints,
} from '@/features/editor/ui/editor/components/importSkeletonClip';
import {
  encodeImportSkeletonMask,
  IMPORT_SKELETON_MASK_WIDTH,
  importSkeletonMaskImage,
} from '@/features/editor/ui/editor/components/importSkeletonMask';

const x = (p: CanvasAnimationPrimitive, i: number) =>
  p.samples[i]!.transform[4];

describe('import skeleton clips', () => {
  it('encode for render-core: a tone and one soft sheen, no slices', () => {
    for (const clip of importSkeletonCatalog.clips) {
      expect(
        encodeAnimationClip(clip, (id) => {
          const image = importSkeletonCatalog.images.find((i) => i.id === id)!;
          return { ...image, assetId: 1 };
        }).byteLength,
      ).toBeGreaterThan(0);
      expect(clip.primitives.map((p) => p.kind)).toEqual([
        'roundedRect',
        'mask',
      ]);
      expect(clip.loop).toBe(true);
      expect(clip.introDurationMs).toBe(IMPORT_SKELETON_FADE_MS);
      expect(clip.durationMs).toBe(
        IMPORT_SKELETON_SWEEP_MS + IMPORT_SKELETON_PAUSE_MS,
      );
    }
  });

  it('fades the tone in, eased, and holds it', () => {
    const [tone] = importSkeletonCatalog.clips[0]!.primitives;
    const opacities = tone!.samples.map((s) => s.opacity);
    expect(opacities[0]).toBe(0);
    expect(opacities.at(-1)).toBe(1);
    expect(tone!.samples.at(-1)!.timeMs).toBe(IMPORT_SKELETON_FADE_MS);
    // Ease out: most of the fade lands early, and never steps back.
    expect(opacities[Math.floor(opacities.length / 2)]!).toBeGreaterThan(0.8);
    opacities.forEach((o, i) =>
      expect(o).toBeGreaterThanOrEqual(opacities[i - 1] ?? 0),
    );
  });

  it('sweeps the sheen across once per loop, eased in and out, then rests off the frame', () => {
    for (const clip of importSkeletonCatalog.clips) {
      const sheen = clip.primitives[1]!;
      const [, , band] = sheen.bounds;
      const shear = sheen.samples[0]!.transform[2];
      // Off the left edge through the fade-in…
      expect(x(sheen, 0) + band).toBeLessThanOrEqual(0);
      expect(sheen.samples[1]!.timeMs).toBe(IMPORT_SKELETON_FADE_MS);
      expect(x(sheen, 1)).toBe(x(sheen, 0));
      // …past the right edge, leaning, at the end of the sweep, where it rests.
      const last = sheen.samples.at(-1)!;
      expect(last.timeMs).toBeCloseTo(
        IMPORT_SKELETON_FADE_MS + IMPORT_SKELETON_SWEEP_MS,
      );
      expect(last.transform[4] + shear * 100).toBeGreaterThanOrEqual(100);
      // Slow at both ends, fastest in the middle, never backwards.
      const steps = sheen.samples
        .slice(1)
        .map((s, i) => s.transform[4] - sheen.samples[i]!.transform[4])
        .slice(1);
      const mid = steps[Math.floor(steps.length / 2)]!;
      expect(steps[0]!).toBeLessThan(mid / 10);
      expect(steps.at(-1)!).toBeLessThan(mid / 10);
      steps.forEach((step) => expect(step).toBeGreaterThanOrEqual(0));
      // Baked at the catalog's rate, so linear interpolation stays smooth.
      expect(
        sheen.samples[2]!.timeMs - sheen.samples[1]!.timeMs,
      ).toBeLessThanOrEqual(1000 / importSkeletonCatalog.sampleRateHz + 1e-6);
    }
  });

  it('holds still under reduced motion: the tone alone', () => {
    for (const clip of importSkeletonCatalog.clips) {
      expect(clip.reducedMotion.primitives).toHaveLength(1);
      const [tone] = clip.reducedMotion.primitives;
      expect(tone!.kind).toBe('roundedRect');
      expect(tone!.samples).toEqual([
        { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 },
      ]);
    }
  });

  it('plays the clip nearest the frame proportions', () => {
    expect(importSkeletonClipId(1440, 3600)).toBe('import-skeleton-3');
    expect(importSkeletonClipId(400, 100)).toBe('import-skeleton-0');
    expect(importSkeletonClipId(0, 0)).toBe('import-skeleton-2');
  });

  it('tones the veil for a light or a dark canvas', () => {
    // A faint cool shade, lifted back to the canvas by the sheen.
    expect(importSkeletonTints('#fafafa')).toEqual([0x0f13200e, 0xffffffb3]);
    // A faint lift, brightened a little more by the sheen.
    expect(importSkeletonTints('#242424')).toEqual([0xffffff0f, 0xffffff14]);
  });
});

describe('import skeleton sheen mask', () => {
  it('is a valid PNG whose alpha rises and falls smoothly to zero at both edges', () => {
    const png = encodeImportSkeletonMask();
    expect(importSkeletonMaskImage.src).toBe(
      `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
    );
    const view = new DataView(png.buffer);
    let offset = 8;
    const chunks: { type: string; data: Uint8Array }[] = [];
    while (offset < png.length) {
      const length = view.getUint32(offset);
      const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
      chunks.push({
        type,
        data: png.subarray(offset + 8, offset + 8 + length),
      });
      offset += 12 + length;
    }
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const pixels = inflateSync(chunks[1]!.data);
    const row = 1 + IMPORT_SKELETON_MASK_WIDTH * 4;
    expect(pixels.length).toBe(row * importSkeletonMaskImage.height);
    const alpha = Array.from(
      { length: IMPORT_SKELETON_MASK_WIDTH },
      (_, i) => pixels[1 + i * 4 + 3]!,
    );
    expect(alpha[0]).toBe(0);
    expect(alpha.at(-1)).toBe(0);
    expect(Math.max(...alpha)).toBe(255);
    // No step anywhere wider than a couple of levels between neighbours.
    alpha
      .slice(1)
      .forEach((a, i) =>
        expect(Math.abs(a - alpha[i]!)).toBeLessThanOrEqual(4),
      );
  });
});
