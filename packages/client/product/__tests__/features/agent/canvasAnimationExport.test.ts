import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  canvasAnimationFingerprint,
  validateCanvasAnimationCatalog,
  validateCanvasAnimationCss,
} from '../../../scripts/canvas-animation-assets/exportCanvasAnimations';

const root = new URL('../../../src/features/agent/ui/', import.meta.url);
const sources = async () => ({
  css: await readFile(new URL('AgentCanvasOverlay.css', root), 'utf8'),
  motionModule: await readFile(new URL('agentCanvasMotion.ts', root), 'utf8'),
});

describe('canvas animation export contract', () => {
  it('fingerprints both sources and the exporter version deterministically', async () => {
    const input = await sources();
    expect(canvasAnimationFingerprint(input)).toMatch(/^[a-f0-9]{64}$/);
    expect(canvasAnimationFingerprint(input)).toBe(
      canvasAnimationFingerprint(input),
    );
    expect(
      canvasAnimationFingerprint({ ...input, css: input.css + ' ' }),
    ).not.toBe(canvasAnimationFingerprint(input));
    expect(
      canvasAnimationFingerprint({
        ...input,
        motionModule: input.motionModule + ' ',
      }),
    ).not.toBe(canvasAnimationFingerprint(input));
  });

  it('rejects visual behavior outside the explicitly supported fixture', async () => {
    const { css } = await sources();
    expect(() => validateCanvasAnimationCss(css)).not.toThrow();
    for (const declaration of [
      'filter: blur(2px)',
      'box-shadow: 0 0 2px red',
      'mix-blend-mode: screen',
      'perspective: 10px',
    ]) {
      expect(() =>
        validateCanvasAnimationCss(
          css + `.agent-canvas-motion { ${declaration}; }`,
        ),
      ).toThrow(/Unsupported/);
    }
  });

  it('validates the production manifest, loop sample bounds, UV padding, and immutable image sizes', async () => {
    const manifest = JSON.parse(
      await readFile(
        new URL('canvas-animation-assets/manifest.json', root),
        'utf8',
      ),
    );
    expect(() => validateCanvasAnimationCatalog(manifest)).not.toThrow();
    expect(manifest.sourceFingerprint).toBe(
      canvasAnimationFingerprint(await sources()),
    );
    expect(manifest.clips.map((clip: { id: string }) => clip.id)).toEqual([
      'loader',
      'breathe',
      'read',
      'look',
      'review',
    ]);
    const loader = manifest.clips[0];
    expect(loader.durationMs).toBe(650);
    expect(loader.introDurationMs).toBe(650);
    expect(
      manifest.clips.map((clip: { durationMs: number }) => clip.durationMs),
    ).toEqual([650, 2200, 1050, 1400, 1400]);
    for (const clip of manifest.clips.slice(2)) {
      expect(clip.introDurationMs).toBe(0);
      expect(clip.primitives[0].samples.at(-1).timeMs).toBe(clip.durationMs);
      expect(clip.reducedMotion.primitives).toEqual([]);
    }
    expect(
      manifest.clips[1].reducedMotion.primitives[0].samples[0].opacity,
    ).toBe(0.2);
    expect(loader.primitives).toHaveLength(9);
    expect(loader.reducedMotion.primitives).toHaveLength(9);
    expect(
      manifest.images.some((image: { id: string }) =>
        image.id.startsWith('loader'),
      ),
    ).toBe(false);
    for (const primitive of loader.primitives) {
      expect(primitive.kind).toBe('roundedRect');
      expect(primitive.radius).toBe(0.5);
      expect(primitive.samples).toHaveLength(156);
      expect(
        primitive.samples.filter(
          (sample: { timeMs: number }) => sample.timeMs >= 650,
        ),
      ).toHaveLength(78);
      expect(primitive.samples.at(-1).timeMs).toBeLessThan(1300);
    }
    for (const primitive of loader.reducedMotion.primitives)
      expect(primitive.samples[0].opacity).toBe(0.4);
    expect(() =>
      validateCanvasAnimationCatalog({ ...manifest, formatVersion: 999 }),
    ).toThrow(/version/);
    const invalid = structuredClone(manifest);
    invalid.images[0].width = 0;
    expect(() => validateCanvasAnimationCatalog(invalid)).toThrow(/image/);
    const bleeding = structuredClone(manifest);
    bleeding.clips[2].primitives.find(
      (primitive: { kind: string }) => primitive.kind === 'mask',
    ).variants[0].frames[0].rect[0] = 0;
    expect(() => validateCanvasAnimationCatalog(bleeding)).toThrow(/padding/);
    const reduced = structuredClone(manifest);
    reduced.clips[0].reducedMotion.primitives[0].samples[0].opacity = 2;
    expect(() => validateCanvasAnimationCatalog(reduced)).toThrow(/sample/);
    for (const image of manifest.images) {
      const png = await readFile(
        new URL(`canvas-animation-assets/${image.src}`, root),
      );
      expect(png.readUInt32BE(16)).toBe(image.width);
      expect(png.readUInt32BE(20)).toBe(image.height);
    }
  });
});
