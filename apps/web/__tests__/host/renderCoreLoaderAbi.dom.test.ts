import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LoadedRenderCore,
  RenderCoreModule,
} from '../../src/host/loadRenderCore.web';

const { createModule } = vi.hoisted(() => ({
  createModule: vi.fn(),
}));

vi.mock('@repo/render-core/dist/render_core.js', () => ({
  default: createModule,
}));

import { loadRenderCore } from '../../src/host/loadRenderCore.web';

const VALID_BUILD_ID = 'a'.repeat(64);
const BUILD_ID_PTR = 32;
const GEOMETRY_PTR = 160;

interface FakeContext {
  readonly context: WebGL2RenderingContext;
  readonly loseContext: ReturnType<typeof vi.fn>;
}

interface FakeModule {
  readonly module: RenderCoreModule;
  readonly registerContext: ReturnType<typeof vi.fn>;
  readonly makeContextCurrent: ReturnType<typeof vi.fn>;
  readonly ccall: ReturnType<typeof vi.fn>;
  readonly geometry: ReturnType<typeof vi.fn>;
}

function context(): FakeContext {
  const loseContext = vi.fn();
  return {
    loseContext,
    context: {
      isContextLost: vi.fn(() => false),
      getExtension: vi.fn((name: string) =>
        name === 'WEBGL_lose_context' ? { loseContext } : null,
      ),
    } as unknown as WebGL2RenderingContext,
  };
}

function fakeModule(buildIdBytes = new TextEncoder().encode(VALID_BUILD_ID)): FakeModule {
  const heap = new Uint8Array(512);
  heap.set(buildIdBytes, BUILD_ID_PTR);
  new Int32Array(heap.buffer, GEOMETRY_PTR, 4).set([-3, 7, 19, 23]);
  const registerContext = vi.fn(() => 1);
  const makeContextCurrent = vi.fn();
  const ccall = vi.fn(() => 0);
  const geometry = vi.fn(() => GEOMETRY_PTR);
  const module = {
    GL: { registerContext, makeContextCurrent },
    ccall,
    HEAPU8: heap,
    HEAPF32: new Float32Array(heap.buffer),
    _renderer_build_id: vi.fn(() => BUILD_ID_PTR),
    _renderer_build_id_len: vi.fn(() => buildIdBytes.length),
    _node_export_geometry: geometry,
    _malloc: vi.fn(() => 256),
    _free: vi.fn(),
    _apply_deltas: vi.fn(() => 0),
    _set_viewport: vi.fn(),
    _resize_surface: vi.fn(() => 0),
    _render: vi.fn(() => 0),
    _set_modifier: vi.fn(),
    _set_modifier_box: vi.fn(),
    _set_modifier_corner: vi.fn(),
    _clean_modifiers: vi.fn(),
    _set_fast_mode: vi.fn(),
    _clear_fast_mode: vi.fn(),
    _set_debug_tiles: vi.fn(),
    _set_phantom_check: vi.fn(),
    _register_asset: vi.fn(),
    _register_asset_rgba: vi.fn(),
    _unregister_asset: vi.fn(),
    _register_font: vi.fn(),
    _unregister_font: vi.fn(),
    _set_chrome: vi.fn(),
    _set_background: vi.fn(),
    _read_frame_metrics: vi.fn(() => 0),
    _sample_pixels: vi.fn(() => 0),
    _sample_pixels_len: vi.fn(() => 0),
    _text_extents: vi.fn(() => 0),
    _text_layout_snapshot: vi.fn(() => 0),
    _text_layout_snapshot_len: vi.fn(() => 0),
    _measure_label: vi.fn(() => 0),
    _export_node: vi.fn(() => 0),
    _export_node_len: vi.fn(() => 0),
    _export_node_pdf: vi.fn(() => 0),
    _export_node_pdf_len: vi.fn(() => 0),
  } as unknown as RenderCoreModule;
  return { module, registerContext, makeContextCurrent, ccall, geometry };
}

function canvasWith(...contexts: FakeContext[]): {
  readonly canvas: HTMLCanvasElement;
  readonly getContext: ReturnType<typeof vi.fn>;
} {
  const canvas = document.createElement('canvas');
  const values = [...contexts];
  const getContext = vi.fn(() => values.shift()?.context ?? null);
  Object.defineProperty(canvas, 'getContext', { value: getContext });
  return { canvas, getContext };
}

async function load(
  fake: FakeModule,
  canvas: HTMLCanvasElement,
  callbacks: Parameters<typeof loadRenderCore>[1] = {},
): Promise<LoadedRenderCore> {
  createModule.mockResolvedValueOnce(fake.module);
  return loadRenderCore(canvas, callbacks);
}

afterEach(() => {
  vi.restoreAllMocks();
  createModule.mockReset();
});

describe('loadRenderCore build identity and geometry ABI', () => {
  it.each([
    ['empty', new Uint8Array()],
    ['uppercase', new TextEncoder().encode('A'.repeat(64))],
    ['short', new TextEncoder().encode('a'.repeat(63))],
    ['non-hex', new TextEncoder().encode(`${'a'.repeat(63)}g`)],
    ['invalid UTF-8', new Uint8Array(64).fill(0xff)],
  ])('rejects %s build identity before acquiring WebGL', async (_name, bytes) => {
    const fake = fakeModule(bytes);
    const gl = context();
    const { canvas, getContext } = canvasWith(gl);

    await expect(load(fake, canvas)).rejects.toThrow(
      'Invalid render-core build identity',
    );
    expect(getContext).not.toHaveBeenCalled();
    expect(gl.loseContext).not.toHaveBeenCalled();
  });

  it('copies a valid build identity before later heap mutation', async () => {
    const fake = fakeModule();
    const gl = context();
    const { canvas } = canvasWith(gl);

    const loaded = await load(fake, canvas);
    fake.module.HEAPU8.fill(0, BUILD_ID_PTR, BUILD_ID_PTR + 64);

    expect(loaded.rendererBuildId).toBe(VALID_BUILD_ID);
    expect(typeof loaded.rendererBuildId).toBe('string');
    loaded.teardown();
  });

  it('forwards geometry arguments and copies signed device bounds', async () => {
    const fake = fakeModule();
    const gl = context();
    const { canvas } = canvasWith(gl);
    const loaded = await load(fake, canvas);

    const geometry = loaded.nodeExportGeometry(41, 1.5, false);
    new Int32Array(fake.module.HEAPU8.buffer, GEOMETRY_PTR, 4).fill(99);

    expect(fake.geometry).toHaveBeenCalledWith(41, 1.5, 0);
    expect(geometry).toEqual({
      deviceLeft: -3,
      deviceTop: 7,
      deviceWidth: 19,
      deviceHeight: 23,
    });
    expect(Object.isFrozen(geometry)).toBe(true);
    loaded.teardown();
  });

  it('refuses a zero pointer or non-positive device size', async () => {
    const fake = fakeModule();
    const gl = context();
    const { canvas } = canvasWith(gl);
    const loaded = await load(fake, canvas);

    fake.geometry.mockReturnValueOnce(0);
    expect(loaded.nodeExportGeometry(1, 1, true)).toBeNull();
    new Int32Array(fake.module.HEAPU8.buffer, GEOMETRY_PTR, 4).set([0, 0, 0, 2]);
    expect(loaded.nodeExportGeometry(1, 1, true)).toBeNull();
    loaded.teardown();
  });
});

describe('loadRenderCore transactional context cleanup', () => {
  it.each(['register', 'make-current', 'init'] as const)(
    'loses an acquired context exactly once when %s fails',
    async (failure) => {
      const fake = fakeModule();
      const gl = context();
      const { canvas } = canvasWith(gl);
      if (failure === 'register') fake.registerContext.mockImplementation(() => {
        throw new Error('register failed');
      });
      if (failure === 'make-current') fake.makeContextCurrent.mockImplementation(() => {
        throw new Error('make current failed');
      });
      if (failure === 'init') fake.ccall.mockReturnValue(3);

      await expect(load(fake, canvas)).rejects.toThrow();
      expect(gl.loseContext).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['canvas lost', 'canvas', 'webglcontextlost', [], [], []],
    [
      'canvas restored',
      'canvas',
      'webglcontextrestored',
      ['webglcontextlost'],
      [],
      [],
    ],
    [
      'document visibility',
      'document',
      'visibilitychange',
      ['webglcontextrestored', 'webglcontextlost'],
      [],
      [],
    ],
    [
      'window pageshow',
      'window',
      'pageshow',
      ['webglcontextrestored', 'webglcontextlost'],
      ['visibilitychange'],
      [],
    ],
  ] as const)(
    'removes only installed listeners when %s installation fails',
    async (
      _name,
      owner,
      failingType,
      expectedCanvas,
      expectedDocument,
      expectedWindow,
    ) => {
      const fake = fakeModule();
      const gl = context();
      const { canvas } = canvasWith(gl);
      const target = owner === 'canvas' ? canvas : owner === 'document' ? document : window;
      const originalAdd = target.addEventListener.bind(target);
      vi.spyOn(target, 'addEventListener').mockImplementation(
        (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
          if (type === failingType) throw new Error('listener failed');
          originalAdd(type, listener, options);
        },
      );
      const removeCanvas = vi.spyOn(canvas, 'removeEventListener');
      const removeDocument = vi.spyOn(document, 'removeEventListener');
      const removeWindow = vi.spyOn(window, 'removeEventListener');

      await expect(load(fake, canvas)).rejects.toThrow('listener failed');
      expect(removeCanvas.mock.calls.map(([type]) => type)).toEqual(expectedCanvas);
      expect(removeDocument.mock.calls.map(([type]) => type)).toEqual(expectedDocument);
      expect(removeWindow.mock.calls.map(([type]) => type)).toEqual(expectedWindow);
      expect(gl.loseContext).toHaveBeenCalledOnce();
    },
  );

  it.each([0, -1, Number.NaN])(
    'rejects invalid context handle %s and loses the acquired context',
    async (handle) => {
      const fake = fakeModule();
      fake.registerContext.mockReturnValue(handle);
      const gl = context();
      const { canvas } = canvasWith(gl);

      await expect(load(fake, canvas)).rejects.toThrow('registerContext');
      expect(fake.makeContextCurrent).not.toHaveBeenCalled();
      expect(gl.loseContext).toHaveBeenCalledOnce();
    },
  );

  it('uses one idempotent cleanup for successful teardown', async () => {
    const fake = fakeModule();
    const gl = context();
    const { canvas } = canvasWith(gl);
    const removeCanvas = vi.spyOn(canvas, 'removeEventListener');
    const removeDocument = vi.spyOn(document, 'removeEventListener');
    const removeWindow = vi.spyOn(window, 'removeEventListener');
    const loaded = await load(fake, canvas);

    loaded.teardown();
    loaded.teardown();

    expect(gl.loseContext).toHaveBeenCalledOnce();
    expect(removeCanvas).toHaveBeenCalledTimes(2);
    expect(removeDocument).toHaveBeenCalledOnce();
    expect(removeWindow).toHaveBeenCalledOnce();
  });

  it('loses a failed restore context without double-losing the original', async () => {
    const fake = fakeModule();
    const original = context();
    const restored = context();
    const { canvas } = canvasWith(original, restored);
    const loaded = await load(fake, canvas);
    fake.registerContext.mockImplementationOnce(() => {
      throw new Error('restore registration failed');
    });

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    loaded.teardown();

    expect(restored.loseContext).toHaveBeenCalledOnce();
    expect(original.loseContext).toHaveBeenCalledOnce();
  });

  it('releases one WebGL object at most once when restore returns the same object', async () => {
    const fake = fakeModule();
    const shared = context();
    const { canvas } = canvasWith(shared, shared);
    const loaded = await load(fake, canvas);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    loaded.teardown();

    expect(shared.loseContext).toHaveBeenCalledOnce();
  });

  it('loses a restore context when reinit returns nonzero', async () => {
    const fake = fakeModule();
    const original = context();
    const restored = context();
    const { canvas } = canvasWith(original, restored);
    const loaded = await load(fake, canvas);
    fake.ccall.mockReturnValueOnce(4);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    loaded.teardown();

    expect(restored.loseContext).toHaveBeenCalledOnce();
    expect(original.loseContext).toHaveBeenCalledOnce();
  });
});
