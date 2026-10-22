import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encodeAnimationClip } from '../../../src/render-core/animations/encodeAnimationClip';
import type { CanvasAnimationCatalog } from '../../../src/render-core/animations/types';
import { ANIMATION_HEADER_OFFSET_DURATION_MS } from '../../../src/render-core/generated/deltaLayoutV2';
import { clip } from './_fixture';
const image = () => ({ assetId: 7, width: 32, height: 32, padding: 2 });
describe('animation clip protocol', () => {
  it('matches the shared Rust fixture, including intro and full atlas dimensions', () => {
    const bytes = encodeAnimationClip(clip, image);
    const expected = readFileSync(
      '../render-core/tests/fixtures/animations/clip.bin',
    );
    expect([...bytes]).toEqual([...expected]);
  });
  it.each([NaN, Infinity, -1, 1e100])(
    'rejects invalid duration %s',
    (durationMs) => {
      expect(() =>
        encodeAnimationClip({ ...clip, durationMs }, image),
      ).toThrow();
    },
  );
  it('rejects durations that underflow on the wire but accepts positive f32 subnormals', () => {
    const empty = { ...clip, introDurationMs: 0, primitives: [] };
    expect(() =>
      encodeAnimationClip({ ...empty, durationMs: 1e-50 }, image),
    ).toThrow();
    const bytes = encodeAnimationClip({ ...empty, durationMs: 1e-40 }, image);
    expect(
      new DataView(bytes.buffer).getFloat32(
        ANIMATION_HEADER_OFFSET_DURATION_MS,
        true,
      ),
    ).toBe(Math.fround(1e-40));
  });
  it('rejects stroke widths that underflow on the wire', () => {
    const primitive = clip.primitives[0]!;
    expect(() =>
      encodeAnimationClip(
        {
          ...clip,
          primitives: [
            {
              ...primitive,
              kind: 'stroke',
              points: [
                [0, 0],
                [1, 1],
              ],
              closed: false,
              widthCssPx: 1e-50,
            },
          ],
        },
        image,
      ),
    ).toThrow();
  });
  it('rejects frame extents that underflow on the wire', () => {
    const primitive = clip.primitives[0]!;
    if (primitive.kind !== 'image' && primitive.kind !== 'mask')
      throw new Error('Expected atlas fixture');
    expect(() =>
      encodeAnimationClip(
        {
          ...clip,
          primitives: [
            {
              ...primitive,
              variants: [
                {
                  ...primitive.variants[0]!,
                  frames: [{ timeMs: 0, rect: [0, 0, 1e-50, 1] }],
                },
              ],
            },
          ],
        },
        image,
      ),
    ).toThrow();
  });
  it('rejects increasing densities that collapse to the same f32', () => {
    const primitive = clip.primitives[0]!;
    if (primitive.kind !== 'image' && primitive.kind !== 'mask')
      throw new Error('Expected atlas fixture');
    const variant = primitive.variants[0]!;
    expect(() =>
      encodeAnimationClip(
        {
          ...clip,
          primitives: [
            {
              ...primitive,
              variants: [
                { ...variant, density: 1 },
                { ...variant, density: 1 + 1e-9 },
              ],
            },
          ],
        },
        image,
      ),
    ).toThrow();
  });
  it('rejects invalid image IDs and out-of-atlas frame rectangles', () => {
    expect(() =>
      encodeAnimationClip(clip, () => ({ ...image(), assetId: 2 ** 32 })),
    ).toThrow();
    expect(() =>
      encodeAnimationClip(clip, () => ({ ...image(), width: 3 })),
    ).toThrow();
  });
  it('preserves a finite exact endpoint and exported static pose', () => {
    const finite = {
      ...clip,
      introDurationMs: 0,
      loop: false,
      primitives: [
        {
          ...clip.primitives[0]!,
          samples: [
            { timeMs: 650, transform: [1, 0, 0, 1, 0, 0] as const, opacity: 0 },
          ],
        },
      ],
      reducedMotion: { primitives: clip.primitives },
    };
    expect(encodeAnimationClip(finite, image).length).toBeGreaterThan(
      encodeAnimationClip(clip, image).length,
    );
  });
});

it('encodes the generated product catalog without dropping finite endpoints or reduced poses', () => {
  const catalog: CanvasAnimationCatalog = JSON.parse(
    readFileSync(
      '../client/product/src/features/agent/ui/canvas-animation-assets/manifest.json',
      'utf8',
    ),
  );
  for (const clip of catalog.clips) {
    const bytes = encodeAnimationClip(clip, (id) => ({
      ...catalog.images.find((image) => image.id === id)!,
      assetId: 1,
    }));
    expect(bytes.length).toBeGreaterThan(0);
  }
});

it('round-trips generic fill geometry and rejects invalid radii', () => {
  const primitive = {
    kind: 'roundedRect' as const,
    bounds: [0, 0, 2, 2] as const,
    radius: 0.5,
    tintSlot: 0,
    samples: [
      { timeMs: 0, transform: [1, 0, 0, 1, 0, 0] as const, opacity: 0.4 },
    ],
  };
  const definition = {
    ...clip,
    primitives: [primitive],
    reducedMotion: { primitives: [primitive] },
  };
  expect([...encodeAnimationClip(definition, image)]).toEqual([
    ...readFileSync('../render-core/tests/fixtures/animations/fill.bin'),
  ]);
  for (const radius of [-1, NaN, Infinity, 2])
    expect(() =>
      encodeAnimationClip(
        { ...definition, primitives: [{ ...primitive, radius }] },
        image,
      ),
    ).toThrow();
});
