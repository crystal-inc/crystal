import type {
  SceneRasterizerBackgroundV1,
  SceneRasterizerViewportV1,
} from '@repo/renderer';
import { describe, expect, it, vi } from 'vitest';
import {
  createDetachedPngComposer,
  type DetachedPngBitmap,
  type DetachedPngComposerDependencies,
  type DetachedPngRoot,
} from '@repo/renderer/render-core/browserCandidateRuntime';

function png(width: number, height: number, extraBytes = 0): Uint8Array {
  const bytes = new Uint8Array(24 + extraBytes);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  new DataView(bytes.buffer).setUint32(8, 13, false);
  bytes.set([73, 72, 68, 82], 12);
  new DataView(bytes.buffer).setUint32(16, width, false);
  new DataView(bytes.buffer).setUint32(20, height, false);
  return bytes;
}

function viewport(
  background: SceneRasterizerBackgroundV1 = { kind: 'transparent' },
  overrides: Partial<SceneRasterizerViewportV1> = {},
): SceneRasterizerViewportV1 {
  return {
    width: 3.1,
    height: 2.1,
    scale: 2,
    contentsOnly: false,
    background,
    maxOutputBytes: 1_000,
    ...overrides,
  };
}

function root(
  rootId: string,
  deviceLeft: number,
  deviceTop: number,
  deviceWidth: number,
  deviceHeight: number,
): DetachedPngRoot {
  return {
    rootId,
    pngBytes: png(deviceWidth, deviceHeight),
    geometry: { deviceLeft, deviceTop, deviceWidth, deviceHeight },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

function setup(output = png(7, 5)) {
  const events: string[] = [];
  const bitmaps: DetachedPngBitmap[] = [];
  const context = {
    clearRect: vi.fn(() => events.push('clear')),
    fillRect: vi.fn(() => events.push('fill')),
    drawImage: vi.fn((bitmap: DetachedPngBitmap, x: number, y: number) => {
      events.push(`draw:${String((bitmap as { id?: string }).id)}:${x}:${y}`);
    }),
    fillStyle: '',
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: (blob: Blob | null) => void) => {
      events.push('toBlob');
      callback({
        size: output.byteLength,
        arrayBuffer: vi.fn(async () =>
          output.buffer.slice(
            output.byteOffset,
            output.byteOffset + output.byteLength,
          ),
        ),
      } as unknown as Blob);
    }),
  };
  let bitmapIndex = 0;
  const dependencies: Partial<DetachedPngComposerDependencies> = {
    createCanvas: vi.fn(() => {
      events.push('canvas');
      return canvas;
    }),
    createBlob: vi.fn(
      (parts) =>
        ({
          parts,
          size: parts.reduce(
            (total, part) =>
              total + (part instanceof Uint8Array ? part.byteLength : 0),
            0,
          ),
        }) as unknown as Blob,
    ),
    createImageBitmap: vi.fn(async (blob: Blob) => {
      const id = ['back', 'front'][bitmapIndex] ?? `bitmap-${bitmapIndex}`;
      const bytes = (blob as unknown as { parts: readonly BlobPart[] })
        .parts[0] as Uint8Array;
      const view = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
      const geometry = {
        width: view.getUint32(16, false),
        height: view.getUint32(20, false),
      };
      bitmapIndex += 1;
      const bitmap = {
        id,
        ...geometry,
        close: vi.fn(() => events.push(`close:${id}`)),
      };
      bitmaps.push(bitmap);
      return bitmap;
    }),
  };
  return {
    composer: createDetachedPngComposer(dependencies),
    dependencies,
    canvas,
    context,
    events,
    bitmaps,
    output,
  };
}

describe('detached PNG composer', () => {
  it('keeps an already framed integer pixel extent at a fractional export scale', async () => {
    const fakes = setup(png(27, 20));
    const result = await fakes.composer.compose({
      roots: [],
      viewport: viewport(undefined, {
        width: 27 / 0.7,
        height: 20 / 0.7,
        scale: 0.7,
      }),
      deviceSize: { width: 27, height: 20 },
      signal: new AbortController().signal,
    });
    expect(result).toMatchObject({ width: 27, height: 20 });
  });

  it('preserves source-order overlap when the caller requests layered composition', async () => {
    const fakes = setup();
    await fakes.composer.compose({
      roots: [root('back', 0, 0, 3, 3), root('front', 1, 1, 2, 2)],
      viewport: viewport(),
      signal: new AbortController().signal,
      overlap: 'source-order',
    });
    expect(fakes.context.drawImage).toHaveBeenNthCalledWith(
      1,
      fakes.bitmaps[0],
      0,
      0,
    );
    expect(fakes.context.drawImage).toHaveBeenNthCalledWith(
      2,
      fakes.bitmaps[1],
      1,
      1,
    );
  });

  it('encodes an OffscreenCanvas surface without requiring document or toBlob', async () => {
    const fakes = setup();
    const convertToBlob = vi.fn(
      async () =>
        new Promise<Blob>((resolve) => {
          fakes.canvas.toBlob((blob) => resolve(blob!));
        }),
    );
    const surface = {
      width: 0,
      height: 0,
      getContext: fakes.canvas.getContext,
      convertToBlob,
    };
    const composer = createDetachedPngComposer({
      ...fakes.dependencies,
      createCanvas: () => surface,
    });
    const result = await composer.compose({
      roots: [],
      viewport: viewport(),
      signal: new AbortController().signal,
    });
    expect(convertToBlob).toHaveBeenCalledExactlyOnceWith({
      type: 'image/png',
    });
    expect(result).toMatchObject({ width: 7, height: 5 });
    expect(result.pngBytes).toEqual(fakes.output);
    expect(surface).toMatchObject({ width: 0, height: 0 });
  });

  it('uses ceil device viewport dimensions, transparent clear, integer placement, and back-to-front three-argument draws', async () => {
    const fakes = setup();
    const roots = [root('back', -1, 3, 2, 2), root('front', 4, -2, 2, 1)];
    const result = await fakes.composer.compose({
      roots,
      viewport: viewport(),
      signal: new AbortController().signal,
    });

    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
    expect(fakes.context.clearRect).toHaveBeenCalledWith(0, 0, 7, 5);
    expect(fakes.context.fillRect).not.toHaveBeenCalled();
    expect(fakes.context.drawImage.mock.calls).toHaveLength(2);
    expect(fakes.context.drawImage.mock.calls[0]).toHaveLength(3);
    expect(fakes.context.drawImage.mock.calls[1]).toHaveLength(3);
    expect(fakes.context.drawImage).toHaveBeenNthCalledWith(
      1,
      fakes.bitmaps[0],
      -1,
      3,
    );
    expect(fakes.context.drawImage).toHaveBeenNthCalledWith(
      2,
      fakes.bitmaps[1],
      4,
      -2,
    );
    expect(fakes.dependencies.createBlob).toHaveBeenNthCalledWith(
      1,
      [roots[0]!.pngBytes],
      { type: 'image/png' },
    );
    expect(fakes.dependencies.createBlob).toHaveBeenNthCalledWith(
      2,
      [roots[1]!.pngBytes],
      { type: 'image/png' },
    );
    expect(fakes.events).toEqual([
      'canvas',
      'clear',
      'draw:back:-1:3',
      'close:back',
      'draw:front:4:-2',
      'close:front',
      'toBlob',
    ]);
    expect(result).toEqual({
      pngBytes: png(7, 5),
      width: 7,
      height: 5,
      diagnostics: [],
    });
    expect(result.pngBytes).not.toBe(fakes.output);
    expect(result.pngBytes.buffer).not.toBe(fakes.output.buffer);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);
  });

  it('unpacks a solid background as 0xRRGGBBAA', async () => {
    const fakes = setup();
    await fakes.composer.compose({
      roots: [],
      viewport: viewport({ kind: 'solid', rgba: 0x11223344 }),
      signal: new AbortController().signal,
    });

    expect(fakes.context.clearRect).not.toHaveBeenCalled();
    expect(fakes.context.fillStyle).toBe(
      'rgba(17, 34, 51, 0.26666666666666666)',
    );
    expect(fakes.context.fillRect).toHaveBeenCalledWith(0, 0, 7, 5);
  });

  it.each([
    [
      'fractional-origin alias',
      [root('a', -1, 0, 3, 2), root('b', 1, 0, 2, 2)],
    ],
    ['rotated/effect padding', [root('a', 0, -2, 5, 6), root('b', 4, 3, 3, 2)]],
    [
      'fractional edge-touch device alias',
      [root('a', 0, 0, 2, 2), root('b', 1, 0, 2, 2)],
    ],
  ] as const)(
    'rejects %s overlap before compositor allocation',
    async (_name, roots) => {
      const fakes = setup();
      await expect(
        fakes.composer.compose({
          roots,
          viewport: viewport(),
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow('overlap');
      expect(fakes.dependencies.createCanvas).not.toHaveBeenCalled();
      expect(fakes.dependencies.createImageBitmap).not.toHaveBeenCalled();
    },
  );

  it('allows safe integer device edge-touch and negative device positions', async () => {
    const fakes = setup();
    await expect(
      fakes.composer.compose({
        roots: [root('a', -4, -3, 2, 2), root('b', -2, -3, 2, 2)],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ width: 7, height: 5 });
    expect(fakes.dependencies.createCanvas).toHaveBeenCalledOnce();
  });

  it('rejects unsafe or fractional device rectangles before allocation', async () => {
    const fakes = setup();
    const invalid = root('invalid', 0.25, 0, 2, 2);
    await expect(
      fakes.composer.compose({
        roots: [invalid],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('device geometry');
    expect(fakes.dependencies.createCanvas).not.toHaveBeenCalled();
  });

  it('rejects singleton device-edge safe-integer overflow before allocation', async () => {
    const fakes = setup();
    await expect(
      fakes.composer.compose({
        roots: [root('overflow', Number.MAX_SAFE_INTEGER, 0, 2, 2)],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('safe integer');
    expect(fakes.dependencies.createCanvas).not.toHaveBeenCalled();
  });

  it('rejects an already-aborted signal before compositor allocation', async () => {
    const fakes = setup();
    const abort = new AbortController();
    abort.abort();
    await expect(
      fakes.composer.compose({
        roots: [],
        viewport: viewport(),
        signal: abort.signal,
      }),
    ).rejects.toHaveProperty('name', 'AbortError');
    expect(fakes.dependencies.createCanvas).not.toHaveBeenCalled();
  });

  it('rejects a missing 2D context and resets the canvas', async () => {
    const fakes = setup();
    fakes.canvas.getContext.mockReturnValueOnce(null);
    await expect(
      fakes.composer.compose({
        roots: [],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('unavailable');
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('rejects root bitmap natural-dimension mismatch and still closes it', async () => {
    const fakes = setup();
    (
      fakes.dependencies.createImageBitmap as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      width: 3,
      height: 2,
      close: vi.fn(() => {
        fakes.events.push('close:mismatch');
        throw new Error('mismatch cleanup failed');
      }),
    });
    await expect(
      fakes.composer.compose({
        roots: [root('root', 0, 0, 2, 2)],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('dimensions');
    expect(fakes.events).toContain('close:mismatch');
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it.each([
    [
      'decoder',
      (fakes: ReturnType<typeof setup>) =>
        (
          fakes.dependencies.createImageBitmap as ReturnType<typeof vi.fn>
        ).mockRejectedValueOnce(new Error('decode failed')),
    ],
    [
      'toBlob',
      (fakes: ReturnType<typeof setup>) =>
        fakes.canvas.toBlob.mockImplementationOnce(() => {
          throw new Error('encode failed');
        }),
    ],
    [
      'null blob',
      (fakes: ReturnType<typeof setup>) =>
        fakes.canvas.toBlob.mockImplementationOnce((callback) =>
          callback(null),
        ),
    ],
    [
      'arrayBuffer',
      (fakes: ReturnType<typeof setup>) =>
        fakes.canvas.toBlob.mockImplementationOnce((callback) =>
          callback({
            arrayBuffer: vi.fn(async () => {
              throw new Error('read failed');
            }),
          } as unknown as Blob),
        ),
    ],
  ] as const)(
    'propagates %s failure and resets the canvas',
    async (_name, arrange) => {
      const fakes = setup();
      arrange(fakes);
      await expect(
        fakes.composer.compose({
          roots: _name === 'decoder' ? [root('root', 0, 0, 2, 2)] : [],
          viewport: viewport(),
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow();
      expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
    },
  );

  it.each([
    ['bad PNG signature', new Uint8Array(24), 'Invalid candidate image header'],
    ['wrong output dimensions', png(8, 5), 'dimensions'],
  ] as const)('rejects %s after encoding', async (_name, output, message) => {
    const fakes = setup(output);
    await expect(
      fakes.composer.compose({
        roots: [],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(message);
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('enforces the byte budget after reading the encoded bytes', async () => {
    const after = setup(png(7, 5, 1));
    await expect(
      after.composer.compose({
        roots: [],
        viewport: viewport({ kind: 'transparent' }, { maxOutputBytes: 24 }),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('byte budget');
    expect(after.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('rejects an oversized encoded blob before reading it', async () => {
    const fakes = setup();
    const arrayBuffer = vi.fn(async () => png(7, 5).buffer);
    fakes.canvas.toBlob.mockImplementationOnce((callback) =>
      callback({
        size: 25,
        arrayBuffer,
      } as unknown as Blob),
    );
    await expect(
      fakes.composer.compose({
        roots: [],
        viewport: viewport({ kind: 'transparent' }, { maxOutputBytes: 24 }),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('byte budget');
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('honors abort at bitmap decode and closes a late bitmap', async () => {
    const fakes = setup();
    const pending = deferred<DetachedPngBitmap>();
    (
      fakes.dependencies.createImageBitmap as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(pending.promise);
    const abort = new AbortController();
    const result = fakes.composer.compose({
      roots: [root('root', 0, 0, 2, 2)],
      viewport: viewport(),
      signal: abort.signal,
    });
    abort.abort();
    await expect(result).rejects.toHaveProperty('name', 'AbortError');
    const late = { width: 2, height: 2, close: vi.fn() };
    pending.resolve(late);
    await Promise.resolve();
    await Promise.resolve();
    expect(late.close).toHaveBeenCalledOnce();
    expect(fakes.context.drawImage).not.toHaveBeenCalled();
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('closes a resolved bitmap when abort wins before its fulfillment microtask', async () => {
    const fakes = setup();
    const bitmap = { width: 2, height: 2, close: vi.fn() };
    (
      fakes.dependencies.createImageBitmap as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(Promise.resolve(bitmap));
    const abort = new AbortController();
    const result = fakes.composer.compose({
      roots: [root('root', 0, 0, 2, 2)],
      viewport: viewport(),
      signal: abort.signal,
    });
    abort.abort();
    await expect(result).rejects.toHaveProperty('name', 'AbortError');
    await Promise.resolve();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(fakes.context.drawImage).not.toHaveBeenCalled();
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('honors abort while waiting for toBlob and suppresses its late callback', async () => {
    const fakes = setup();
    let callback!: (blob: Blob | null) => void;
    fakes.canvas.toBlob.mockImplementationOnce((next) => {
      callback = next;
    });
    const abort = new AbortController();
    const result = fakes.composer.compose({
      roots: [],
      viewport: viewport(),
      signal: abort.signal,
    });
    await Promise.resolve();
    abort.abort();
    await expect(result).rejects.toHaveProperty('name', 'AbortError');
    const arrayBuffer = vi.fn(async () => png(7, 5).buffer);
    callback({ arrayBuffer } as unknown as Blob);
    await Promise.resolve();
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('honors abort while reading the blob and never publishes late bytes', async () => {
    const fakes = setup();
    const pending = deferred<ArrayBuffer>();
    fakes.canvas.toBlob.mockImplementationOnce((callback) =>
      callback({
        arrayBuffer: vi.fn(() => pending.promise),
      } as unknown as Blob),
    );
    const abort = new AbortController();
    const result = fakes.composer.compose({
      roots: [],
      viewport: viewport(),
      signal: abort.signal,
    });
    await Promise.resolve();
    abort.abort();
    await expect(result).rejects.toHaveProperty('name', 'AbortError');
    pending.resolve(png(7, 5).buffer);
    await Promise.resolve();
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('closes every decoded bitmap and resets the canvas even when cleanup throws', async () => {
    const fakes = setup();
    const first = {
      width: 2,
      height: 2,
      close: vi.fn(() => {
        throw new Error('close failed');
      }),
    };
    (
      fakes.dependencies.createImageBitmap as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce(first);
    await expect(
      fakes.composer.compose({
        roots: [root('root', 0, 0, 2, 2)],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('close failed');
    expect(first.close).toHaveBeenCalledOnce();
    expect(fakes.canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('attempts both canvas reset dimensions and preserves the operation error when reset throws', async () => {
    const fakes = setup();
    let width = 0;
    let height = 0;
    const resets: string[] = [];
    Object.defineProperties(fakes.canvas, {
      width: {
        configurable: true,
        get: () => width,
        set: (value: number) => {
          if (value === 0) {
            resets.push('width');
            throw new Error('width reset failed');
          }
          width = value;
        },
      },
      height: {
        configurable: true,
        get: () => height,
        set: (value: number) => {
          if (value === 0) resets.push('height');
          height = value;
        },
      },
    });
    fakes.canvas.toBlob.mockImplementationOnce(() => {
      throw new Error('encode failed');
    });
    await expect(
      fakes.composer.compose({
        roots: [],
        viewport: viewport(),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('encode failed');
    expect(resets).toEqual(['width', 'height']);
    expect(height).toBe(0);
  });
});
