import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  createNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
} from '@repo/engine/serialization';

import * as rendererPublicApi from '../../src';
import type {
  FrozenSceneResourceSourceV1 as PublicFrozenSceneResourceSourceV1,
  SceneFontKeyV1 as PublicSceneFontKeyV1,
} from '../../src';
import type { CandidateRenderRequiredResourceV1 } from '../../src/render-core/candidateRenderContracts';
import {
  createFrozenSceneResourceSource,
  createRasterByteSource,
  isVerifiedSceneResourceSource,
  type FrozenSceneFontResourceV1,
  type FrozenSceneImageResourceV1,
} from '../../src/render-core/SceneResourceSource';

function resourceBundle() {
  return createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'font-a',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        subsetTag: 'latin-ext',
        bytes: [1, 2, 3],
      },
    ],
    images: [
      {
        id: 'image-a',
        mimeType: 'image/png',
        width: 2,
        height: 3,
        bytes: [4, 5, 6, 7],
      },
    ],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
}

function orderedResourceBundle() {
  return createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'z-font',
        family: 'Alpha',
        weight: 400,
        style: 'normal',
        bytes: [10, 11],
      },
      {
        id: 'a-font',
        family: 'Alpha',
        weight: 400,
        style: 'normal',
        bytes: [12],
      },
      {
        id: 'm-font',
        family: 'Beta',
        weight: 300,
        style: 'italic',
        bytes: [13, 14, 15],
      },
      {
        id: 'b-font',
        family: 'Alpha',
        weight: 300,
        style: 'italic',
        bytes: [16],
      },
      {
        id: 'c-font',
        family: 'Alpha',
        weight: 300,
        style: 'normal',
        bytes: [17],
      },
      {
        id: 'd-font',
        family: 'Alpha',
        weight: 500,
        style: 'normal',
        bytes: [18],
      },
    ],
    images: [
      {
        id: 'z-image',
        mimeType: 'image/webp',
        width: 7,
        height: 8,
        bytes: [20, 21],
      },
      {
        id: 'a-image',
        mimeType: 'image/jpeg',
        width: 5,
        height: 6,
        bytes: [22],
      },
    ],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
}

describe('createFrozenSceneResourceSource', () => {
  it('certifies only validated sources, not lookalike or proxy sources', () => {
    const bundle = resourceBundle();
    const source = createFrozenSceneResourceSource(bundle);
    expect(isVerifiedSceneResourceSource(source)).toBe(true);
    expect(isVerifiedSceneResourceSource({ ...source })).toBe(false);
    expect(isVerifiedSceneResourceSource(new Proxy(source, {}))).toBe(false);
    expect(() => createFrozenSceneResourceSource({ ...bundle, images: bundle.images.map(image => ({ ...image, bytes: [99] })) })).toThrow(/hash mismatch/);
  });

  it('S1 exposes the frozen resource source constructor', () => {
    // Mutation caught: remove or rename the public constructor.
    expect(createFrozenSceneResourceSource).toBeTypeOf('function');
  });

  it('normalizes false fallback metadata without changing the candidate resource hash', () => {
    const bundle = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'font-a',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          isFallback: false,
          bytes: [1, 2, 3],
        },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const font = createFrozenSceneResourceSource(bundle).getFontById('font-a')!;

    expect(font.isFallback).toBeUndefined();
    expect(
      hashNativeSceneResourceEntry('font', {
        id: font.id,
        family: font.family,
        weight: font.weight,
        style: font.style,
        bytes: Array.from(font.bytes),
      }),
    ).toBe(font.contentHash);
  });

  it('S1 snapshots caller-owned font and image bytes at construction', () => {
    // Mutation caught: retain a caller-owned byte array in the source.
    const canonical = resourceBundle();
    const callerBundle = {
      ...canonical,
      fonts: canonical.fonts.map((font) => ({
        ...font,
        bytes: [...font.bytes],
      })),
      images: canonical.images.map((image) => ({
        ...image,
        bytes: [...image.bytes],
      })),
    };
    const source = createFrozenSceneResourceSource(callerBundle);

    callerBundle.fonts[0]!.bytes[0] = 99;
    callerBundle.images[0]!.bytes[0] = 88;

    expect(source.getFontById('font-a')?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(source.getFontById('font-a')?.subsetTag).toBe('latin-ext');
    expect(source.getImage('image-a')?.bytes).toEqual(
      new Uint8Array([4, 5, 6, 7]),
    );
  });

  it('S1 returns fresh tuple-lookup font wrappers and bytes', () => {
    // Mutation caught: return the internally owned tuple-match wrapper or bytes.
    const source = createFrozenSceneResourceSource(resourceBundle());
    const key = { family: 'Inter', weight: 400, style: 'normal' } as const;
    const first = source.getFont(key)!;
    first.bytes[0] = 99;
    const second = source.getFont(key)!;

    expect(second).not.toBe(first);
    expect(second.bytes).not.toBe(first.bytes);
    expect(second.bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('S1 returns fresh id-lookup font wrappers and bytes', () => {
    // Mutation caught: return the internally owned id-match wrapper or bytes.
    const source = createFrozenSceneResourceSource(resourceBundle());
    const first = source.getFontById('font-a')!;
    first.bytes[1] = 99;
    const second = source.getFontById('font-a')!;

    expect(second).not.toBe(first);
    expect(second.bytes).not.toBe(first.bytes);
    expect(second.bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('S1 returns fresh image wrappers and bytes', () => {
    // Mutation caught: return the internally owned image wrapper or bytes.
    const source = createFrozenSceneResourceSource(resourceBundle());
    const first = source.getImage('image-a')!;
    first.bytes[2] = 99;
    const second = source.getImage('image-a')!;

    expect(second).not.toBe(first);
    expect(second.bytes).not.toBe(first.bytes);
    expect(second.bytes).toEqual(new Uint8Array([4, 5, 6, 7]));
  });

  it('S1 returns fresh font lists, wrappers, and bytes', () => {
    // Mutation caught: return the internal font list, wrapper, or byte array.
    const source = createFrozenSceneResourceSource(resourceBundle());
    const first = source.listFonts();
    first[0]!.bytes[0] = 99;
    const second = source.listFonts();

    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);
    expect(second[0]!.bytes).not.toBe(first[0]!.bytes);
    expect(second[0]!.bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('S1 returns fresh image lists, wrappers, and bytes', () => {
    // Mutation caught: return the internal image list, wrapper, or byte array.
    const source = createFrozenSceneResourceSource(resourceBundle());
    const first = source.listImages();
    first[0]!.bytes[3] = 99;
    const second = source.listImages();

    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);
    expect(second[0]!.bytes).not.toBe(first[0]!.bytes);
    expect(second[0]!.bytes).toEqual(new Uint8Array([4, 5, 6, 7]));
  });

  it('S2 returns undefined for missing ids and font tuples', () => {
    // Mutation caught: add fallback-to-first behavior for any missing lookup.
    const source = createFrozenSceneResourceSource(resourceBundle());

    expect(
      source.getFont({ family: 'Missing', weight: 900, style: 'italic' }),
    ).toBeUndefined();
    expect(source.getFontById('missing-font')).toBeUndefined();
    expect(source.getImage('missing-image')).toBeUndefined();
  });

  it('S2 preserves exact id metadata and derives byte lengths from bytes', () => {
    // Mutation caught: trust another length unit or normalize resource metadata.
    const bundle = orderedResourceBundle();
    const source = createFrozenSceneResourceSource(bundle);
    const font = bundle.fonts.find(({ id }) => id === 'z-font')!;
    const image = bundle.images.find(({ id }) => id === 'z-image')!;

    expect(source.getFontById('z-font')).toEqual({
      kind: 'font',
      id: 'z-font',
      contentHash: font.contentHash,
      byteLength: 2,
      family: 'Alpha',
      weight: 400,
      style: 'normal',
      bytes: new Uint8Array([10, 11]),
    });
    expect(source.getImage('z-image')).toEqual({
      kind: 'image',
      id: 'z-image',
      contentHash: image.contentHash,
      byteLength: 2,
      mimeType: 'image/webp',
      declaredWidth: 7,
      declaredHeight: 8,
      bytes: new Uint8Array([20, 21]),
    });
  });

  it('S2 chooses the lowest code-unit id for duplicate font tuples', () => {
    // Mutation caught: choose the last matching tuple or bundle insertion order.
    const source = createFrozenSceneResourceSource(orderedResourceBundle());

    expect(
      source.getFont({ family: 'Alpha', weight: 400, style: 'normal' })?.id,
    ).toBe('a-font');
    expect(source.getFontById('z-font')?.id).toBe('z-font');
  });

  it('S2 orders fonts by tuple, normal before italic, then id', () => {
    // Mutation caught: preserve bundle id order instead of font tuple order.
    const source = createFrozenSceneResourceSource(orderedResourceBundle());

    expect(source.listFonts().map(({ id }) => id)).toEqual([
      'c-font',
      'b-font',
      'a-font',
      'z-font',
      'd-font',
      'm-font',
    ]);
  });

  it('S2 orders images by code-unit id', () => {
    // Mutation caught: reverse or preserve non-canonical caller image order.
    const source = createFrozenSceneResourceSource(orderedResourceBundle());

    expect(source.listImages().map(({ id }) => id)).toEqual([
      'a-image',
      'z-image',
    ]);
  });

  it('S3 freezes the source and every wrapper without freezing typed arrays', () => {
    // Mutation caught: omit Object.freeze on the public source or wrappers.
    const source = createFrozenSceneResourceSource(resourceBundle());
    const wrappers = [
      source.getFont({ family: 'Inter', weight: 400, style: 'normal' })!,
      source.getFontById('font-a')!,
      source.getImage('image-a')!,
      ...source.listFonts(),
      ...source.listImages(),
    ];

    expect(Object.isFrozen(source)).toBe(true);
    for (const wrapper of wrappers) {
      expect(Object.isFrozen(wrapper)).toBe(true);
      expect(Object.isFrozen(wrapper.bytes)).toBe(false);
    }
  });

  it('S3 keeps frozen resources assignable to candidate required-resource arms', () => {
    // Mutation caught: drift a public resource DTO away from candidate contracts.
    expectTypeOf<Omit<FrozenSceneFontResourceV1, 'bytes'>>().toMatchTypeOf<
      Extract<CandidateRenderRequiredResourceV1, { kind: 'font' }>
    >();
    expectTypeOf<Omit<FrozenSceneImageResourceV1, 'bytes'>>().toMatchTypeOf<
      Extract<CandidateRenderRequiredResourceV1, { kind: 'image' }>
    >();
  });

  it('S3 exposes only frozen read APIs and no live-loader surface', () => {
    // Mutation caught: add acquire, subscribe, product, or a visible registry adapter.
    const source = createFrozenSceneResourceSource(resourceBundle());

    expect(Object.keys(source).sort()).toEqual([
      'getFont',
      'getFontById',
      'getImage',
      'kind',
      'listFonts',
      'listImages',
      'listPrograms',
    ]);
    expect(source.kind).toBe('frozen');
    expect('acquire' in source).toBe(false);
    expect('subscribe' in source).toBe(false);
    expect('product' in source).toBe(false);
  });

  it('S3 root-exports the intended source API but no internal traversal policy', () => {
    // Mutation caught: omit the root API or leak the collector's deep policy seam.
    expect(rendererPublicApi.createFrozenSceneResourceSource).toBe(
      createFrozenSceneResourceSource,
    );
    expect('NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1' in rendererPublicApi).toBe(
      false,
    );
    expectTypeOf<PublicSceneFontKeyV1>().toMatchTypeOf<{
      readonly family: string;
      readonly weight: number;
      readonly style: 'normal' | 'italic';
    }>();
    expectTypeOf<PublicFrozenSceneResourceSourceV1>().toMatchTypeOf<{
      readonly kind: 'frozen';
    }>();
  });
});

describe('frozen scene resource source — program definitions', () => {
  it('lists the bundle programs without their content hash, as private copies', () => {
    const wave = {
      id: 'wave',
      name: 'Wave',
      role: 'fill' as const,
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [
        { name: 'speed', label: 'Speed', type: 'number' as const, min: 0, max: 4, default: 1 },
      ],
    };
    const source = createFrozenSceneResourceSource(
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
        programs: [wave],
      }),
    );

    const first = source.listPrograms();
    expect(first).toEqual([wave]);
    (first[0]!.inputs as unknown as { name: string }[])[0]!.name = 'mutated';
    expect(source.listPrograms()).toEqual([wave]);
    expect(createFrozenSceneResourceSource(resourceBundle()).listPrograms()).toEqual([]);
  });
});


describe('in-process raster bytes', () => {
  it('owns binary subviews and produces the same digest and metadata as the wire codec', async () => {
    const data = Uint8Array.from({ length: 8200 }, (_, index) => index % 256);
    const bytes = data.subarray(2, 8199);
    const font = { id: 'a', family: 'A', weight: 400, style: 'normal', isFallback: false } as const;
    const image = { id: 'i', mimeType: 'image/png', width: 7, height: 11 } as const;
    const wire = createFrozenSceneResourceSource(createNativeSceneResourceBundle({
      ...resourceBundle(), fonts: [{ ...font, bytes: Array.from(bytes) }], images: [{ ...image, bytes: [0, 1, 10, 255] }],
    }));
    const pending = createRasterByteSource([{ ...font, bytes }], [{ ...image, bytes: new Uint8Array([0, 1, 10, 255]) }]);
    data.fill(99);
    const source = await pending;
    source.getFontById('a')!.bytes.fill(0);
    expect(source.listFonts()).toEqual(wire.listFonts());
    expect(source.listImages()).toEqual(wire.listImages());
  });

  it('rejects duplicate faces, invalid dimensions and abandoned work', async () => {
    const bytes = Uint8Array.of(1);
    const face = { id: 'f', family: 'Test', weight: 400, style: 'italic', bytes } as const;
    await expect(createRasterByteSource([face, { ...face, id: 'other' }], [])).rejects.toThrow(/duplicate/);
    await expect(createRasterByteSource([], [{ id: 'i', width: 0, height: 1, mimeType: 'image/png', bytes }])).rejects.toThrow();
    await expect(createRasterByteSource([face], [], AbortSignal.abort())).rejects.toThrow();
  });
});
