import * as serialization from '@repo/engine/serialization';
import {
  createNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
} from '@repo/engine/serialization';
import type {
  CandidateRenderRequiredResourceV1,
  FrozenSceneFontResourceV1,
  FrozenSceneImageResourceV1,
  FrozenSceneResourceSourceV1,
} from '@repo/renderer';
import { createFrozenSceneResourceSource } from '@repo/renderer';
import { describe, expect, it, vi } from 'vitest';
import {
  CandidateResourceDeadlineError,
  createCandidateResourceDecoder,
  parseCandidateImageDimensions,
  type CandidateResourceDecoderDependencies,
} from '@repo/renderer/render-core/browserCandidateRuntime';

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  new DataView(bytes.buffer).setUint32(8, 13, false);
  bytes.set([73, 72, 68, 82], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function jpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x00,
    0x03,
    0x11,
    0x00,
    0xff,
    0xd9,
  ]);
}

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function jpegOrientation6(width: number, height: number): Uint8Array {
  const app1ExifOrientation6 = new Uint8Array([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49,
    0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  const base = jpeg(width, height);
  return concatBytes(base.slice(0, 2), app1ExifOrientation6, base.slice(2));
}

function jpegAfterSegments(
  width: number,
  height: number,
  count: number,
): Uint8Array {
  const segment = new Uint8Array([0xff, 0xe0, 0x00, 0x02]);
  return concatBytes(
    new Uint8Array([0xff, 0xd8]),
    ...Array.from({ length: count }, () => segment),
    jpeg(width, height).slice(8),
  );
}

function jpegAfterOneMibOfSegments(width: number, height: number): Uint8Array {
  const segment = new Uint8Array(65_537);
  segment.set([0xff, 0xe0, 0xff, 0xff]);
  return concatBytes(
    new Uint8Array([0xff, 0xd8]),
    ...Array.from({ length: 16 }, () => segment),
    jpeg(width, height).slice(2),
  );
}

function webp(
  variant: 'VP8 ' | 'VP8L' | 'VP8X',
  width: number,
  height: number,
): Uint8Array {
  let payload: Uint8Array;
  if (variant === 'VP8 ') {
    payload = new Uint8Array(10);
    payload.set([0x9d, 0x01, 0x2a], 3);
    new DataView(payload.buffer).setUint16(6, width, true);
    new DataView(payload.buffer).setUint16(8, height, true);
  } else if (variant === 'VP8L') {
    payload = new Uint8Array(5);
    const w = width - 1;
    const h = height - 1;
    payload.set([
      0x2f,
      w & 0xff,
      ((w >>> 8) & 0x3f) | ((h & 0x03) << 6),
      (h >>> 2) & 0xff,
      (h >>> 10) & 0x0f,
    ]);
  } else {
    payload = new Uint8Array(10);
    const view = new DataView(payload.buffer);
    const w = width - 1;
    const h = height - 1;
    payload.set([w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff], 4);
    payload.set([h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff], 7);
    void view;
  }
  const bytes = new Uint8Array(20 + payload.length + (payload.length & 1));
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  bytes.set(new TextEncoder().encode('WEBP'), 8);
  bytes.set(new TextEncoder().encode(variant), 12);
  new DataView(bytes.buffer).setUint32(16, payload.length, true);
  bytes.set(payload, 20);
  return bytes;
}

function font(
  id: string,
  bytes = new Uint8Array([1, 2, 3]),
): FrozenSceneFontResourceV1 {
  const contentHash = hashNativeSceneResourceEntry('font', {
    id,
    family: `Family ${id}`,
    weight: 600,
    style: 'italic',
    bytes: Array.from(bytes),
  });
  return Object.freeze({
    kind: 'font',
    id,
    contentHash,
    byteLength: bytes.length,
    family: `Family ${id}`,
    weight: 600,
    style: 'italic',
    bytes,
  });
}

function image(
  id: string,
  bytes: Uint8Array,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp',
  declaredWidth: number,
  declaredHeight: number,
): FrozenSceneImageResourceV1 {
  const contentHash = hashNativeSceneResourceEntry('image', {
    id,
    mimeType,
    width: declaredWidth,
    height: declaredHeight,
    bytes: Array.from(bytes),
  });
  return Object.freeze({
    kind: 'image',
    id,
    contentHash,
    byteLength: bytes.length,
    mimeType,
    declaredWidth,
    declaredHeight,
    bytes,
  });
}

function source(
  fonts: readonly FrozenSceneFontResourceV1[] = [],
  images: readonly FrozenSceneImageResourceV1[] = [],
): FrozenSceneResourceSourceV1 {
  return Object.freeze({
    kind: 'frozen',
    getFont: (key) =>
      fonts.find(
        (entry) =>
          entry.family === key.family &&
          entry.weight === key.weight &&
          entry.style === key.style,
      ),
    getFontById: (id) => fonts.find((entry) => entry.id === id),
    getImage: (id) => images.find((entry) => entry.id === id),
    listFonts: () => fonts,
    listImages: () => images,
    listPrograms: () => [],
  });
}

function bitmap(width: number, height: number) {
  return { width, height, close: vi.fn() };
}

function dependencies(
  overrides: Partial<CandidateResourceDecoderDependencies> = {},
) {
  const drawImage = vi.fn();
  const getImageData = vi.fn(
    (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4).fill(7),
    }),
  );
  const getContext = vi.fn(() => ({ drawImage, getImageData }));
  const createOffscreenCanvas = vi.fn((width: number, height: number) => ({
    width,
    height,
    getContext,
  }));
  const createBlob = vi.fn(
    (parts: readonly BlobPart[], options: BlobPropertyBag) => ({
      parts,
      type: options.type ?? '',
    }),
  );
  const createImageBitmap = vi.fn(async () => bitmap(2, 3));
  const createFontFace = vi.fn(() => ({ load: vi.fn(async () => undefined) }));
  const deps: CandidateResourceDecoderDependencies = {
    createBlob,
    createFontFace,
    createImageBitmap,
    createOffscreenCanvas,
    now: () => 0,
    ...overrides,
  };
  return {
    deps,
    createBlob,
    createFontFace,
    createImageBitmap: deps.createImageBitmap as ReturnType<typeof vi.fn>,
    createOffscreenCanvas,
    drawImage,
    getContext,
    getImageData,
  };
}

function input(
  requiredResources: readonly CandidateRenderRequiredResourceV1[],
  frozenSource: FrozenSceneResourceSourceV1,
  signal = new AbortController().signal,
  remainingMs = 1_000,
) {
  return { requiredResources, source: frozenSource, signal, remainingMs };
}

describe('candidate resource decoder', () => {
  it('accepts canonical codec hashes for frozen font and image resources', async () => {
    const imageId = 'b'.repeat(40);
    const bundle = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'canonical-font',
          family: 'Canonical Font',
          weight: 500,
          style: 'normal',
          subsetTag: 'latin-ext',
          bytes: [1, 2, 3],
        },
      ],
      images: [
        {
          id: imageId,
          mimeType: 'image/png',
          width: 2,
          height: 3,
          bytes: Array.from(png(2, 3)),
        },
      ],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const frozenSource = createFrozenSceneResourceSource(bundle);
    const fontResource = frozenSource.getFontById('canonical-font')!;
    const imageResource = frozenSource.getImage(imageId)!;
    const fakes = dependencies({
      createImageBitmap: vi.fn(async () => bitmap(2, 3)),
    });

    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([fontResource, imageResource], frozenSource),
    );

    expect(result.acknowledgements).toEqual([
      expect.objectContaining({
        status: 'ready',
        kind: 'font',
        id: 'canonical-font',
      }),
      expect.objectContaining({ status: 'ready', kind: 'image', id: imageId }),
    ]);
    expect(result.fonts).toEqual([
      expect.objectContaining({
        id: 'canonical-font',
        subsetTag: 'latin-ext',
      }),
    ]);
    expect(result.images).toHaveLength(1);
  });

  it('rejects byte mutations against canonical font and image entry hashes', async () => {
    const imageId = 'c'.repeat(40);
    const bundle = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'mutation-font',
          family: 'Mutation Font',
          weight: 400,
          style: 'normal',
          bytes: [1, 2, 3],
        },
      ],
      images: [
        {
          id: imageId,
          mimeType: 'image/png',
          width: 2,
          height: 3,
          bytes: Array.from(png(2, 3)),
        },
      ],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const canonical = createFrozenSceneResourceSource(bundle);
    const requiredFont = canonical.getFontById('mutation-font')!;
    const requiredImage = canonical.getImage(imageId)!;
    const mutatedFont = Object.freeze({
      ...requiredFont,
      bytes: new Uint8Array([1, 2, 4]),
    });
    const mutatedImageBytes = new Uint8Array(requiredImage.bytes);
    mutatedImageBytes[mutatedImageBytes.length - 1] ^= 1;
    const mutatedImage = Object.freeze({
      ...requiredImage,
      bytes: mutatedImageBytes,
    });
    const fakes = dependencies();

    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input(
        [requiredFont, requiredImage],
        source([mutatedFont], [mutatedImage]),
      ),
    );

    expect(result.acknowledgements).toEqual([
      expect.objectContaining({
        status: 'unsupported',
        reason: 'content-hash-mismatch',
      }),
      expect.objectContaining({
        status: 'unsupported',
        reason: 'content-hash-mismatch',
      }),
    ]);
    expect(fakes.createFontFace).not.toHaveBeenCalled();
    expect(fakes.createBlob).not.toHaveBeenCalled();
  });

  it('returns frozen acknowledgements in input order despite async completion order', async () => {
    const first = font('first');
    const second = font('second');
    const firstLoad = deferred<unknown>();
    const secondLoad = deferred<unknown>();
    const calls = [firstLoad, secondLoad];
    const fakes = dependencies({
      createFontFace: vi.fn(() => ({
        load: vi.fn(() => calls.shift()!.promise),
      })),
    });
    const decoder = createCandidateResourceDecoder(fakes.deps);
    const pending = decoder.decode(
      input([first, second], source([first, second])),
    );

    expect(fakes.deps.createFontFace).toHaveBeenCalledTimes(2);
    secondLoad.resolve(undefined);
    firstLoad.resolve(undefined);
    const result = await pending;

    expect(result.acknowledgements.map(({ id }) => id)).toEqual([
      'first',
      'second',
    ]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.acknowledgements)).toBe(true);
    expect(result.acknowledgements.every(Object.isFrozen)).toBe(true);
  });

  it.each([
    ['missing-source', undefined],
    ['resource-identity-mismatch', { family: 'Wrong family' }],
    ['resource-identity-mismatch', { kind: 'image' }],
    ['byte-length-mismatch', { byteLength: 99 }],
  ] as const)(
    'reports stable %s without allocating',
    async (reason, mutation) => {
      const required = font('font');
      const stored = mutation
        ? ({ ...required, ...mutation } as FrozenSceneFontResourceV1)
        : undefined;
      const fakes = dependencies();
      const result = await createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source(stored ? [stored] : [])),
      );

      expect(result.acknowledgements).toEqual([
        expect.objectContaining({ status: 'unsupported', id: 'font', reason }),
      ]);
      expect(
        (result.acknowledgements[0] as { reason: string }).reason.length,
      ).toBeLessThan(128);
      expect(fakes.createFontFace).not.toHaveBeenCalled();
    },
  );

  it('distinguishes a canonical resource-entry hash mismatch from matching source metadata', async () => {
    const required = font('font');
    const stored = Object.freeze({
      ...required,
      bytes: new Uint8Array([9, 9, 9]),
    });
    const fakes = dependencies();
    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([stored])),
    );
    expect(result.acknowledgements[0]).toEqual(
      expect.objectContaining({
        status: 'unsupported',
        reason: 'content-hash-mismatch',
      }),
    );
    expect(fakes.createFontFace).not.toHaveBeenCalled();
  });

  it('rechecks the deadline after hashing before publishing a mismatch', async () => {
    const required = font('font');
    const stored = Object.freeze({
      ...required,
      bytes: new Uint8Array([9, 9, 9]),
    });
    let calls = 0;
    const fakes = dependencies({ now: () => (calls++ < 3 ? 0 : 2) });
    const freeze = vi.spyOn(Object, 'freeze');
    let publishedMismatch = false;
    try {
      await expect(
        createCandidateResourceDecoder(fakes.deps).decode(
          input([required], source([stored]), new AbortController().signal, 1),
        ),
      ).rejects.toBeInstanceOf(CandidateResourceDeadlineError);
      publishedMismatch = freeze.mock.calls.some(
        ([value]) =>
          typeof value === 'object' &&
          value !== null &&
          'reason' in value &&
          value.reason === 'content-hash-mismatch',
      );
    } finally {
      freeze.mockRestore();
    }
    expect(publishedMismatch).toBe(false);
    expect(fakes.createFontFace).not.toHaveBeenCalled();
  });

  it('validates a private FontFace with exact descriptors and retains cloned bytes', async () => {
    const bytes = new Uint8Array([4, 5, 6]);
    const required = font('font', bytes);
    const load = vi.fn(async () => undefined);
    const createFontFace = vi.fn(() => ({ load }));
    const add = vi.fn();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add },
    });
    const decoder = createCandidateResourceDecoder(
      dependencies({ createFontFace }).deps,
    );
    const result = await decoder.decode(input([required], source([required])));
    bytes.fill(99);

    expect(createFontFace).toHaveBeenCalledWith(
      'Family font',
      expect.any(ArrayBuffer),
      { weight: '600', style: 'italic' },
    );
    expect(load).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
    expect([...result.fonts[0]!.bytes]).toEqual([4, 5, 6]);
    expect(Object.isFrozen(result.fonts[0])).toBe(true);
  });

  it('reports a FontFace load rejection as unsupported without retaining it', async () => {
    const required = font('font');
    const fakes = dependencies({
      createFontFace: vi.fn(() => ({
        load: vi.fn(async () => {
          throw new Error('bad font');
        }),
      })),
    });
    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([required])),
    );
    expect(result.acknowledgements[0]).toEqual(
      expect.objectContaining({
        status: 'unsupported',
        reason: 'font-decode-failed',
      }),
    );
    expect(result.fonts).toEqual([]);
  });

  it('treats a browser image decoder AbortError as decode failure while signals are live', async () => {
    const bytes = png(2, 3);
    const required = image('image', bytes, 'image/png', 2, 3);
    const fakes = dependencies({
      createImageBitmap: vi.fn(async () => {
        throw new DOMException('browser decoder refused input', 'AbortError');
      }),
    });
    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([], [required])),
    );
    expect(result.acknowledgements[0]).toEqual(
      expect.objectContaining({
        status: 'unsupported',
        reason: 'image-decode-failed',
      }),
    );
  });

  it.each([
    ['image/png', png(7, 9), { width: 7, height: 9 }],
    ['image/jpeg', jpeg(11, 13), { width: 11, height: 13 }],
    ['image/webp', webp('VP8 ', 17, 19), { width: 17, height: 19 }],
    ['image/webp', webp('VP8L', 23, 29), { width: 23, height: 29 }],
    ['image/webp', webp('VP8X', 31, 37), { width: 31, height: 37 }],
  ] as const)(
    'parses bounded %s raw dimensions',
    (mimeType, bytes, dimensions) => {
      expect(parseCandidateImageDimensions(bytes, mimeType)).toEqual(
        dimensions,
      );
    },
  );

  it.each([
    ['truncated PNG', png(2, 3).slice(0, 23), 'image/png'],
    ['bad PNG signature', new Uint8Array(33), 'image/png'],
    ['truncated JPEG segment', jpeg(2, 3).slice(0, 14), 'image/jpeg'],
    [
      'JPEG without SOF',
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      'image/jpeg',
    ],
    ['truncated WebP', webp('VP8X', 2, 3).slice(0, 22), 'image/webp'],
    [
      'unknown WebP variant',
      new TextEncoder().encode('RIFF\u0004\u0000\u0000\u0000WEBPFAIL'),
      'image/webp',
    ],
    ['header/mime disagreement', png(2, 3), 'image/jpeg'],
  ] as const)('rejects malformed %s', (_name, bytes, mimeType) => {
    expect(() => parseCandidateImageDimensions(bytes, mimeType)).toThrow();
  });

  it('rechecks the deadline after header parsing before publishing malformed input', async () => {
    const bytes = png(2, 3);
    bytes[0] = 0;
    const required = image('image', bytes, 'image/png', 2, 3);
    let calls = 0;
    const fakes = dependencies({ now: () => (calls++ < 5 ? 0 : 2) });
    const freeze = vi.spyOn(Object, 'freeze');
    let publishedMalformed = false;
    try {
      await expect(
        createCandidateResourceDecoder(fakes.deps).decode(
          input(
            [required],
            source([], [required]),
            new AbortController().signal,
            1,
          ),
        ),
      ).rejects.toBeInstanceOf(CandidateResourceDeadlineError);
      publishedMalformed = freeze.mock.calls.some(
        ([value]) =>
          typeof value === 'object' &&
          value !== null &&
          'reason' in value &&
          value.reason === 'image-header-invalid',
      );
    } finally {
      freeze.mockRestore();
    }
    expect(publishedMalformed).toBe(false);
    expect(fakes.createBlob).not.toHaveBeenCalled();
  });

  it('caps JPEG traversal at 1024 length-delimited segments', () => {
    expect(
      parseCandidateImageDimensions(
        jpegAfterSegments(2, 3, 1_023),
        'image/jpeg',
      ),
    ).toEqual({
      width: 2,
      height: 3,
    });
    expect(() =>
      parseCandidateImageDimensions(
        jpegAfterSegments(2, 3, 1_024),
        'image/jpeg',
      ),
    ).toThrow();
  });

  it('refuses to search past the first 1 MiB of a JPEG header', () => {
    expect(jpegAfterOneMibOfSegments(2, 3).length).toBeGreaterThan(1024 * 1024);
    expect(() =>
      parseCandidateImageDimensions(
        jpegAfterOneMibOfSegments(2, 3),
        'image/jpeg',
      ),
    ).toThrow();
  });

  it.each([
    ['dimension at max', png(8_192, 1), true],
    ['dimension max plus one', png(8_193, 1), false],
    ['pixel count at max', png(8_000, 8_000), true],
    ['pixel count max plus one', png(8_000, 8_001), false],
  ] as const)(
    'gates raw %s before Blob/decode allocation',
    async (_name, bytes, accepted) => {
      const required = image('image', bytes, 'image/png', 1, 1);
      const fakes = dependencies({
        createImageBitmap: vi.fn(async () => {
          throw new Error('stop after header gate');
        }),
      });
      const result = await createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([], [required])),
      );
      expect(fakes.createBlob).toHaveBeenCalledTimes(accepted ? 1 : 0);
      expect(fakes.createImageBitmap).toHaveBeenCalledTimes(accepted ? 1 : 0);
      expect(result.acknowledgements[0]).toEqual(
        expect.objectContaining({
          status: 'unsupported',
          reason: accepted ? 'image-decode-failed' : 'image-limits-exceeded',
        }),
      );
    },
  );

  it('reserves the shared aggregate decoded-pixel budget before browser allocation', async () => {
    const exact = image('exact', png(8_000, 8_000), 'image/png', 8_000, 8_000);
    const over = image('over', png(1, 1), 'image/png', 1, 1);
    const fakes = dependencies({
      createImageBitmap: vi.fn(async () => {
        throw new Error('stop after aggregate reservation');
      }),
    });

    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([exact, over], source([], [exact, over])),
    );

    expect(fakes.createBlob).toHaveBeenCalledOnce();
    expect(fakes.createImageBitmap).toHaveBeenCalledOnce();
    expect(result.acknowledgements).toEqual([
      expect.objectContaining({ id: 'exact', reason: 'image-decode-failed' }),
      expect.objectContaining({ id: 'over', reason: 'image-limits-exceeded' }),
    ]);
  });

  it('runs at most three browser image decodes while retaining input-order results', async () => {
    const required = Array.from({ length: 4 }, (_, index) =>
      image(`image-${index}`, png(2, 3), 'image/png', 2, 3),
    );
    const pendingBitmaps = required.map(() =>
      deferred<ReturnType<typeof bitmap>>(),
    );
    let nextBitmap = 0;
    const fakes = dependencies({
      createImageBitmap: vi.fn(() => pendingBitmaps[nextBitmap++]!.promise),
    });

    const pending = createCandidateResourceDecoder(fakes.deps).decode(
      input(required, source([], required)),
    );
    expect(fakes.createImageBitmap).toHaveBeenCalledTimes(3);

    pendingBitmaps[0]!.resolve(bitmap(2, 3));
    await vi.waitFor(() =>
      expect(fakes.createImageBitmap).toHaveBeenCalledTimes(4),
    );
    pendingBitmaps.slice(1).forEach((entry) => entry.resolve(bitmap(2, 3)));
    const result = await pending;

    expect(result.acknowledgements.map(({ id }) => id)).toEqual(
      required.map(({ id }) => id),
    );
    expect(result.images).toHaveLength(4);
  });

  it.each(['abort', 'dispose'] as const)(
    'settles queued decode work on %s and closes active late bitmaps',
    async (mode) => {
      const required = Array.from({ length: 4 }, (_, index) =>
        image(`image-${index}`, png(2, 3), 'image/png', 2, 3),
      );
      const pendingBitmaps = required.map(() =>
        deferred<ReturnType<typeof bitmap>>(),
      );
      let nextBitmap = 0;
      const abort = new AbortController();
      const removeEventListener = vi.spyOn(abort.signal, 'removeEventListener');
      const fakes = dependencies({
        createImageBitmap: vi.fn(() => pendingBitmaps[nextBitmap++]!.promise),
      });
      const decoder = createCandidateResourceDecoder(fakes.deps);
      const pending = decoder.decode(
        input(required, source([], required), abort.signal),
      );
      expect(fakes.createImageBitmap).toHaveBeenCalledTimes(3);

      if (mode === 'abort') abort.abort();
      else decoder.dispose();
      await expect(pending).rejects.toHaveProperty('name', 'AbortError');
      expect(fakes.createImageBitmap).toHaveBeenCalledTimes(3);
      expect(removeEventListener).toHaveBeenCalledTimes(3);

      const late = pendingBitmaps.slice(0, 3).map(() => bitmap(2, 3));
      late.forEach((decoded, index) => pendingBitmaps[index]!.resolve(decoded));
      await Promise.resolve();
      expect(
        late.every((decoded) => decoded.close.mock.calls.length === 1),
      ).toBe(true);
    },
  );

  it('stops queued browser allocation when the shared deadline expires', async () => {
    const required = Array.from({ length: 4 }, (_, index) =>
      image(`image-${index}`, png(2, 3), 'image/png', 2, 3),
    );
    const pendingBitmaps = required.map(() =>
      deferred<ReturnType<typeof bitmap>>(),
    );
    let nextBitmap = 0;
    let expired = false;
    const fakes = dependencies({
      createImageBitmap: vi.fn(() => pendingBitmaps[nextBitmap++]!.promise),
      now: () => (expired ? 1_001 : 0),
    });
    const pending = createCandidateResourceDecoder(fakes.deps).decode(
      input(
        required,
        source([], required),
        new AbortController().signal,
        1_000,
      ),
    );
    expect(fakes.createImageBitmap).toHaveBeenCalledTimes(3);

    expired = true;
    const first = bitmap(2, 3);
    pendingBitmaps[0]!.resolve(first);
    await expect(pending).rejects.toBeInstanceOf(
      CandidateResourceDeadlineError,
    );
    expect(fakes.createImageBitmap).toHaveBeenCalledTimes(3);

    const late = [bitmap(2, 3), bitmap(2, 3)];
    pendingBitmaps[1]!.resolve(late[0]!);
    pendingBitmaps[2]!.resolve(late[1]!);
    expect(first.close).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(
        late.every((decoded) => decoded.close.mock.calls.length === 1),
      ).toBe(true);
    });
  });

  it.each([
    ['image/png', png(2, 3)],
    ['image/jpeg', jpeg(2, 3)],
    ['image/webp', webp('VP8X', 2, 3)],
  ] as const)(
    'forwards %s only after the header gate and reads exact RGBA',
    async (mimeType, bytes) => {
      const required = image('image', bytes, mimeType, 2, 3);
      const decoded = bitmap(2, 3);
      const fakes = dependencies({
        createImageBitmap: vi.fn(async () => decoded),
      });
      const result = await createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([], [required])),
      );

      expect(fakes.createBlob).toHaveBeenCalledWith([expect.any(Uint8Array)], {
        type: mimeType,
      });
      expect(fakes.createImageBitmap).toHaveBeenCalledWith(
        expect.objectContaining({ type: mimeType }),
        {
          imageOrientation: 'from-image',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        },
      );
      expect(fakes.createOffscreenCanvas).toHaveBeenCalledWith(2, 3);
      expect(fakes.drawImage).toHaveBeenCalledWith(decoded, 0, 0);
      expect(result.images[0]).toEqual(
        expect.objectContaining({ width: 2, height: 3 }),
      );
      expect(result.images[0]!.rgba).toHaveLength(24);
      expect(decoded.close).toHaveBeenCalledOnce();
    },
  );

  it('accepts orientation-6 JPEG raw W×H only after oriented bitmap matches H×W', async () => {
    const bytes = jpegOrientation6(4, 2);
    expect([...bytes.slice(22, 28)]).toEqual([
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00,
    ]);
    expect([...bytes.slice(30, 32)]).toEqual([0x06, 0x00]);
    const required = image('rotated', bytes, 'image/jpeg', 2, 4);
    const decoded = bitmap(2, 4);
    const fakes = dependencies({
      createImageBitmap: vi.fn(async () => decoded),
    });
    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([], [required])),
    );
    expect(result.acknowledgements[0]).toEqual(
      expect.objectContaining({
        status: 'ready',
        decodedWidth: 2,
        decodedHeight: 4,
      }),
    );
    expect(fakes.createOffscreenCanvas).toHaveBeenCalledWith(2, 4);
    expect(decoded.close).toHaveBeenCalledOnce();
  });

  it.each([
    ['declaration mismatch', 3, 2, 'decoded-dimensions-mismatch'],
    ['oriented limit failure', 8_193, 1, 'image-limits-exceeded'],
  ] as const)(
    'closes the bitmap and avoids canvas on %s',
    async (_name, width, height, reason) => {
      const bytes = png(2, 3);
      const required = image('image', bytes, 'image/png', 2, 3);
      const decoded = bitmap(width, height);
      const fakes = dependencies({
        createImageBitmap: vi.fn(async () => decoded),
      });
      const result = await createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([], [required])),
      );
      expect(result.acknowledgements[0]).toEqual(
        expect.objectContaining({ status: 'unsupported', reason }),
      );
      expect(fakes.createOffscreenCanvas).not.toHaveBeenCalled();
      expect(decoded.close).toHaveBeenCalledOnce();
    },
  );

  it('rejects a wrong RGBA length and closes the bitmap', async () => {
    const bytes = png(2, 3);
    const required = image('image', bytes, 'image/png', 2, 3);
    const decoded = bitmap(2, 3);
    const fakes = dependencies({
      createImageBitmap: vi.fn(async () => decoded),
    });
    fakes.getImageData.mockReturnValueOnce({ data: new Uint8ClampedArray(23) });
    const result = await createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([], [required])),
    );
    expect(result.acknowledgements[0]).toEqual(
      expect.objectContaining({
        status: 'unsupported',
        reason: 'rgba-length-mismatch',
      }),
    );
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(result.images).toEqual([]);
  });

  it('rechecks the local deadline immediately before drawImage', async () => {
    const bytes = png(2, 3);
    const required = image('image', bytes, 'image/png', 2, 3);
    const decoded = bitmap(2, 3);
    let expired = false;
    const fakes = dependencies({
      createImageBitmap: vi.fn(async () => decoded),
      now: () => (expired ? 2 : 0),
    });
    fakes.getContext.mockImplementationOnce(() => {
      expired = true;
      return { drawImage: fakes.drawImage, getImageData: fakes.getImageData };
    });

    await expect(
      createCandidateResourceDecoder(fakes.deps).decode(
        input(
          [required],
          source([], [required]),
          new AbortController().signal,
          1,
        ),
      ),
    ).rejects.toBeInstanceOf(CandidateResourceDeadlineError);
    expect(fakes.drawImage).not.toHaveBeenCalled();
    expect(decoded.close).toHaveBeenCalledOnce();
  });

  it.each([0, -1, 1.5, Number.MAX_VALUE])(
    'rejects invalid declared dimension %s before allocation',
    async (declaredWidth) => {
      const bytes = png(2, 3);
      const canonical = image('image', bytes, 'image/png', 2, 3);
      const required = Object.freeze({ ...canonical, declaredWidth });
      const fakes = dependencies();
      const result = await createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([], [required])),
      );
      expect(result.acknowledgements[0]).toEqual(
        expect.objectContaining({
          status: 'unsupported',
          reason: 'invalid-declared-dimensions',
        }),
      );
      expect(fakes.createBlob).not.toHaveBeenCalled();
    },
  );

  it('rejects an already-aborted operation before allocation', async () => {
    const required = font('font');
    const abort = new AbortController();
    abort.abort();
    const fakes = dependencies();
    await expect(
      createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([required]), abort.signal),
      ),
    ).rejects.toHaveProperty('name', 'AbortError');
    expect(fakes.createFontFace).not.toHaveBeenCalled();
  });

  it('aborts a pending FontFace load without publishing state', async () => {
    const required = font('font');
    const load = deferred<unknown>();
    const abort = new AbortController();
    const fakes = dependencies({
      createFontFace: vi.fn(() => ({ load: vi.fn(() => load.promise) })),
    });
    const pending = createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([required]), abort.signal),
    );
    abort.abort();
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');
    load.resolve(undefined);
    await Promise.resolve();
  });

  it('throws the local deadline error before the next allocation', async () => {
    const required = font('font');
    const fakes = dependencies({ now: () => 2 });
    await expect(
      createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([required]), new AbortController().signal, 0),
      ),
    ).rejects.toBeInstanceOf(CandidateResourceDeadlineError);
    expect(fakes.createFontFace).not.toHaveBeenCalled();
  });

  it('uses a deadline error when time expires between the await check and race setup', async () => {
    const required = font('font');
    let calls = 0;
    const fakes = dependencies({ now: () => (calls++ < 7 ? 0 : 2) });
    await expect(
      createCandidateResourceDecoder(fakes.deps).decode(
        input([required], source([required]), new AbortController().signal, 1),
      ),
    ).rejects.toBeInstanceOf(CandidateResourceDeadlineError);
  });

  it('closes a bitmap that resolves after abort and never publishes success', async () => {
    const bytes = png(2, 3);
    const required = image('image', bytes, 'image/png', 2, 3);
    const late = deferred<ReturnType<typeof bitmap>>();
    const abort = new AbortController();
    const fakes = dependencies({
      createImageBitmap: vi.fn(() => late.promise),
    });
    const decoder = createCandidateResourceDecoder(fakes.deps);
    const pending = decoder.decode(
      input([required], source([], [required]), abort.signal),
    );
    abort.abort();
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');

    const decoded = bitmap(2, 3);
    late.resolve(decoded);
    await Promise.resolve();
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(fakes.createOffscreenCanvas).not.toHaveBeenCalled();
  });

  it('closes an already-resolved bitmap when abort wins before its microtask', async () => {
    const bytes = png(2, 3);
    const required = image('image', bytes, 'image/png', 2, 3);
    const late = deferred<ReturnType<typeof bitmap>>();
    const abort = new AbortController();
    const fakes = dependencies({
      createImageBitmap: vi.fn(() => late.promise),
    });
    const pending = createCandidateResourceDecoder(fakes.deps).decode(
      input([required], source([], [required]), abort.signal),
    );
    const decoded = bitmap(2, 3);
    late.resolve(decoded);
    abort.abort();

    await expect(pending).rejects.toHaveProperty('name', 'AbortError');
    await Promise.resolve();
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(fakes.createOffscreenCanvas).not.toHaveBeenCalled();
  });

  it('closes a late bitmap after disposal without an unhandled rejection', async () => {
    const bytes = png(2, 3);
    const required = image('image', bytes, 'image/png', 2, 3);
    const late = deferred<ReturnType<typeof bitmap>>();
    const fakes = dependencies({
      createImageBitmap: vi.fn(() => late.promise),
    });
    const decoder = createCandidateResourceDecoder(fakes.deps);
    const pending = decoder.decode(input([required], source([], [required])));
    decoder.dispose();
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');

    const decoded = bitmap(2, 3);
    late.resolve(decoded);
    await Promise.resolve();
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(fakes.createOffscreenCanvas).not.toHaveBeenCalled();
  });
});

it('reuses verified immutable source hashes but verifies lookalike sources', async () => {
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'owned',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: [1, 2, 3],
      },
    ],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  const owned = createFrozenSceneResourceSource(bundle);
  const required = owned.getFontById('owned')!;
  const previousCopy = owned.getFontById('owned')!;
  previousCopy.bytes.fill(99);
  const hash = vi.spyOn(serialization, 'hashNativeSceneResourceEntry');
  const fakes = dependencies();
  const decoder = createCandidateResourceDecoder(fakes.deps);
  try {
    const verified = await decoder.decode(input([required], owned));
    expect(verified.acknowledgements[0]?.status).toBe('ready');
    expect(hash).not.toHaveBeenCalled();
    await decoder.decode(input([required], { ...owned }));
    expect(hash).toHaveBeenCalledOnce();
  } finally {
    decoder.dispose();
    hash.mockRestore();
  }
});

it('does not borrow provenance from a source replaced during lookup', async () => {
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'owned',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: [1, 2, 3],
      },
    ],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  const owned = createFrozenSceneResourceSource(bundle);
  const required = owned.getFontById('owned')!;
  const forged = {
    ...owned,
    getFontById: () => {
      request.source = owned;
      return { ...required, bytes: new Uint8Array([1, 2, 4]) };
    },
  };
  const request = input([required], forged);
  const fakes = dependencies();
  const decoder = createCandidateResourceDecoder(fakes.deps);
  try {
    const result = await decoder.decode(request);
    expect(result.acknowledgements[0]).toMatchObject({
      status: 'unsupported',
      reason: 'content-hash-mismatch',
    });
    expect(fakes.createFontFace).not.toHaveBeenCalled();
  } finally {
    decoder.dispose();
  }
});
