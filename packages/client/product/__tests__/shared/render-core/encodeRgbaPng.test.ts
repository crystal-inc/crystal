import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadRenderCore } from '@/shared/render-core/loadRenderCore';
import { encodeRgbaPng } from '@/shared/render-core/encodeRgbaPng';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const renderCoreModule = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@repo/render-core/dist/render_core.js', () => ({
  default: () => Promise.resolve(renderCoreModule.value),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('encodeRgbaPng', () => {
  it('passes full dimensions and unmodified alpha-bearing corner pixels to OffscreenCanvas', async () => {
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255, // top-left: opaque red
      0, 255, 0, 128, // top-right: translucent green
      0, 0, 255, 64, // bottom-left: translucent blue
      255, 255, 0, 0, // bottom-right: transparent yellow
    ]);
    const { environment, offscreenSize, putImageData } = createEnvironment();

    await expect(encodeRgbaPng(rgba, 2, 2, environment)).resolves.toEqual(PNG_BYTES);

    const [imageData, x, y] = putImageData.mock.calls[0]!;
    expect([x, y]).toEqual([0, 0]);
    expect(offscreenSize()).toEqual({ width: 2, height: 2 });
    expect(imageData.width).toBe(2);
    expect(imageData.height).toBe(2);
    expect(Array.from(imageData.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(imageData.data.slice(4, 8))).toEqual([0, 255, 0, 128]);
    expect(Array.from(imageData.data.slice(8, 12))).toEqual([0, 0, 255, 64]);
    expect(Array.from(imageData.data.slice(12, 16))).toEqual([255, 255, 0, 0]);
  });

  it('returns PNG bytes copied away from the encoder buffer', async () => {
    const sourceBytes = PNG_BYTES.slice();
    const { environment } = createEnvironment(sourceBytes.buffer);

    const encoded = await encodeRgbaPng(new Uint8ClampedArray(4), 1, 1, environment);
    sourceBytes[0] = 0;

    expect(encoded).toEqual(PNG_BYTES);
  });

  it('uses an unattached HTML canvas when OffscreenCanvas is unavailable', async () => {
    const { canvas, environment, createElement, putImageData } = createEnvironment();
    delete environment.OffscreenCanvas;

    await expect(encodeRgbaPng(new Uint8ClampedArray(4), 1, 1, environment)).resolves.toEqual(PNG_BYTES);

    expect(createElement).toHaveBeenCalledWith('canvas');
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
    expect(putImageData).toHaveBeenCalledOnce();
  });
});

describe('loadRenderCore readFrame', () => {
  it('copies a complete frame away from the mutable WASM heap', async () => {
    const heap = new Uint8Array(32);
    heap.set([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 64, 255, 255, 0, 0], 8);
    renderCoreModule.value = fakeRenderCoreModule(heap, 8, 16);
    installDomEventTargets();

    const loaded = await loadRenderCore(fakeCanvas(2, 2));
    const frame = loaded.readFrame(2, 2);
    heap.fill(0, 8, 24);

    expect(frame).toEqual({
      data: new Uint8ClampedArray([
        255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 64, 255, 255, 0, 0,
      ]),
      width: 2,
      height: 2,
    });
  });

  it.each([
    ['reports a short buffer', 8, 15],
    ['reports a pointer outside the WASM heap', 24, 16],
  ])('returns null when render-core %s', async (_description, pointer, length) => {
    renderCoreModule.value = fakeRenderCoreModule(new Uint8Array(32), pointer, length);
    installDomEventTargets();

    const loaded = await loadRenderCore(fakeCanvas(2, 2));

    expect(loaded.readFrame(2, 2)).toBeNull();
  });
});

function createEnvironment(buffer: ArrayBuffer = PNG_BYTES.buffer.slice(0)): {
  environment: NonNullable<Parameters<typeof encodeRgbaPng>[3]>;
  canvas: HTMLCanvasElement;
  offscreenSize: () => { width: number; height: number } | null;
  putImageData: ReturnType<typeof vi.fn>;
  createElement: ReturnType<typeof vi.fn>;
} {
  const putImageData = vi.fn();
  const context = { putImageData } as unknown as CanvasRenderingContext2D;
  const canvas = {
    getContext: vi.fn(() => context),
    toBlob: (callback: BlobCallback) => callback({ arrayBuffer: async () => buffer } as Blob),
  } as unknown as HTMLCanvasElement;
  const createElement = vi.fn(() => canvas);
  let encodedOffscreenSize: { width: number; height: number } | null = null;

  class FakeOffscreenCanvas {
    constructor(width: number, height: number) {
      encodedOffscreenSize = { width, height };
    }

    getContext(): OffscreenCanvasRenderingContext2D {
      return context as unknown as OffscreenCanvasRenderingContext2D;
    }

    async convertToBlob(): Promise<Blob> {
      return { arrayBuffer: async () => buffer } as Blob;
    }
  }

  return {
    environment: {
      createImageData: (data, width, height) => ({ data, width, height }) as ImageData,
      OffscreenCanvas: FakeOffscreenCanvas as unknown as typeof OffscreenCanvas,
      document: { createElement } as unknown as Document,
    },
    canvas,
    offscreenSize: () => encodedOffscreenSize,
    putImageData,
    createElement,
  };
}

function fakeRenderCoreModule(heap: Uint8Array, pointer: number, length: number): unknown {
  return {
    GL: { registerContext: () => 1, makeContextCurrent: () => {} },
    ccall: () => 0,
    HEAPU8: heap,
    HEAPF32: new Float32Array(),
    _sample_pixels: () => pointer,
    _sample_pixels_len: () => length,
  };
}

function fakeCanvas(width: number, height: number): HTMLCanvasElement {
  return {
    width,
    height,
    getContext: () => ({
      isContextLost: () => false,
      getExtension: () => null,
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;
}

function installDomEventTargets(): void {
  const eventTarget = { addEventListener: () => {}, removeEventListener: () => {} };
  vi.stubGlobal('document', eventTarget);
  vi.stubGlobal('window', eventTarget);
}
