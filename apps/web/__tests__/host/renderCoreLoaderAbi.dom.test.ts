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

function fakeModule(
  buildIdBytes = new TextEncoder().encode(VALID_BUILD_ID),
): FakeModule {
  const heap = new Uint8Array(1024);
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
    _register_animation_clip: vi.fn(),
    _supports_animation_instance_transitions: vi.fn(() => 1),
    _supports_frame_growth: vi.fn(() => 1),
    _supports_animation_follow: vi.fn(() => 1),
    _needs_animation_frame: vi.fn(() => 0),
    _register_asset_rgba: vi.fn(),
    _unregister_asset: vi.fn(),
    _register_font: vi.fn(),
    _unregister_font: vi.fn(),
    _set_chrome: vi.fn(),
    _set_background: vi.fn(),
    _read_frame_metrics: vi.fn(() => 0),
    _sample_pixels: vi.fn(() => 0),
    _sample_pixels_len: vi.fn(() => 0),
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
  ])(
    'rejects %s build identity before acquiring WebGL',
    async (_name, bytes) => {
      const fake = fakeModule(bytes);
      const gl = context();
      const { canvas, getContext } = canvasWith(gl);

      await expect(load(fake, canvas)).rejects.toThrow(
        'Invalid render-core build identity',
      );
      expect(getContext).not.toHaveBeenCalled();
      expect(gl.loseContext).not.toHaveBeenCalled();
    },
  );

  it('copies build identity and signed export bounds from WASM and refuses invalid geometry', async () => {
    const fake = fakeModule();
    const gl = context();
    const { canvas } = canvasWith(gl);

    const loaded = await load(fake, canvas);
    fake.module.HEAPU8.fill(0, BUILD_ID_PTR, BUILD_ID_PTR + 64);

    expect(loaded.rendererBuildId).toBe(VALID_BUILD_ID);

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

    fake.geometry.mockReturnValueOnce(0);
    expect(loaded.nodeExportGeometry(1, 1, true)).toBeNull();
    new Int32Array(fake.module.HEAPU8.buffer, GEOMETRY_PTR, 4).set([
      0, 0, 0, 2,
    ]);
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
      if (failure === 'register')
        fake.registerContext.mockImplementation(() => {
          throw new Error('register failed');
        });
      if (failure === 'make-current')
        fake.makeContextCurrent.mockImplementation(() => {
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
      const target =
        owner === 'canvas' ? canvas : owner === 'document' ? document : window;
      const originalAdd = target.addEventListener.bind(target);
      vi.spyOn(target, 'addEventListener').mockImplementation(
        (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | AddEventListenerOptions,
        ) => {
          if (type === failingType) throw new Error('listener failed');
          originalAdd(type, listener, options);
        },
      );
      const removeCanvas = vi.spyOn(canvas, 'removeEventListener');
      const removeDocument = vi.spyOn(document, 'removeEventListener');
      const removeWindow = vi.spyOn(window, 'removeEventListener');

      await expect(load(fake, canvas)).rejects.toThrow('listener failed');
      expect(removeCanvas.mock.calls.map(([type]) => type)).toEqual(
        expectedCanvas,
      );
      expect(removeDocument.mock.calls.map(([type]) => type)).toEqual(
        expectedDocument,
      );
      expect(removeWindow.mock.calls.map(([type]) => type)).toEqual(
        expectedWindow,
      );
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

const RESOURCE_PTR = 320;
const MIB = 1024 * 1024;
function resourceModule() {
  const fake = fakeModule();
  let generation = 0;
  let revision = 0;
  let cap = 512 * MIB;
  const pack = () => {
    new Float64Array(fake.module.HEAPU8.buffer, RESOURCE_PTR, 13).set([
      512 * MIB,
      cap,
      cap,
      cap,
      Math.min(cap, 128 * MIB),
      Math.min(cap, 256 * MIB),
      21,
      7,
      3,
      17,
      11,
      revision,
      MIB,
    ]);
    return RESOURCE_PTR;
  };
  const claim = vi.fn((owner: number) => {
    generation = owner;
    return pack();
  });
  const read = vi.fn((owner: number) => (owner === generation ? pack() : 0));
  const set = vi.fn((owner: number, nextRevision: number, target: number) => {
    if (owner !== generation || nextRevision <= revision || target < MIB)
      return 0;
    revision = nextRevision;
    cap = target;
    return pack();
  });
  const discard = vi.fn((owner: number) => (owner === generation ? pack() : 0));
  Object.assign(fake.module, {
    _claim_resource_budget: claim,
    _read_resource_budget: read,
    _set_resource_budget: set,
    _discard_derived_resources: discard,
  });
  return { ...fake, claim, read, set, discard, pack };
}

describe('loadRenderCore canvas resource capability at WASM/GL I/O', () => {
  it('keeps the explicit independent fallback for an older module', async () => {
    const fake = fakeModule();
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);
    expect(loaded.resourceBudget).toBeUndefined();
    loaded.teardown();
  });

  it('claims once, decodes the actual 13-f64 layout, copies observations and applies qualified receipts', async () => {
    const fake = resourceModule();
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);
    const port = loaded.resourceBudget!;
    const first = await port.read();
    expect(first).toMatchObject({
      referenceTargetBytes: 512 * MIB,
      configuredTargetBytes: 512 * MIB,
      representableMinimumBytes: MIB,
      contextBudgetedBytes: 21,
      contextPurgeableBytes: 7,
      externalEffectBytes: 3,
      cpuEncodedBytesEstimate: 17,
      cpuRgbaBytesEstimate: 11,
      revision: 0,
      deviceResidentBytes: null,
      pinnedBytes: null,
      inFlightBytes: null,
      reclaimedBytes: null,
      gpuCompleted: null,
    });
    expect(first.auxiliaryDomains?.map((item) => item.observedBytes)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    new Float64Array(fake.module.HEAPU8.buffer, RESOURCE_PTR, 13).fill(99);
    expect(first.contextBudgetedBytes).toBe(21);
    await port.read();
    expect(fake.claim).toHaveBeenCalledOnce();
    expect(fake.read).toHaveBeenCalledOnce();
    const owner = fake.claim.mock.calls[0]![0];
    const receipt = await port.apply({ revision: 1, targetBytes: 64 * MIB });
    expect(fake.set).toHaveBeenCalledWith(owner, 1, 64 * MIB);
    expect(receipt).toMatchObject({
      revision: 1,
      hostInstance: first.hostInstance,
      observation: {
        configuredTargetBytes: 64 * MIB,
        cpuDecodedLimitBytes: 64 * MIB,
        retainedTextLimitBytes: 64 * MIB,
      },
    });
    fake.set.mockImplementationOnce(() => {
      fake.pack();
      return RESOURCE_PTR;
    });
    await expect(
      port.apply({ revision: 2, targetBytes: 32 * MIB }),
    ).rejects.toThrow('Stale resource quota');
    loaded.teardown();
  });

  it('rejects malformed heap observations and unsafe quota arguments', async () => {
    const fake = resourceModule();
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);
    const port = loaded.resourceBudget!;
    await port.read();
    fake.read.mockImplementationOnce(() => {
      fake.pack();
      new Float64Array(fake.module.HEAPU8.buffer, RESOURCE_PTR, 13)[7] =
        Number.NaN;
      return RESOURCE_PTR;
    });
    await expect(port.read()).rejects.toThrow('Invalid resource observation');
    fake.read.mockReturnValueOnce(1000);
    await expect(port.read()).rejects.toThrow(
      'Canvas resource owner unavailable',
    );
    for (const intent of [
      { revision: 0, targetBytes: MIB },
      { revision: 1, targetBytes: 1.5 },
      { revision: 1, targetBytes: Number.MAX_SAFE_INTEGER + 1 },
    ])
      await expect(port.apply(intent)).rejects.toThrow(
        'Invalid resource quota',
      );
    expect(fake.set).not.toHaveBeenCalled();
    loaded.teardown();
  });

  it('suspends hidden render admission, drops only hidden derived state and returns visibly', async () => {
    const fake = resourceModule();
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);
    const port = loaded.resourceBudget!;
    await port.read();
    await port.discardDerived();
    expect(fake.discard).not.toHaveBeenCalled();
    port.setVisible!(false);
    expect(loaded.render(0, 16)).toBe(0);
    expect(fake.module._render).not.toHaveBeenCalled();
    await port.discardDerived();
    expect(fake.discard).toHaveBeenCalledOnce();
    port.setVisible!(true);
    loaded.render(0, 16);
    expect(fake.module._render).toHaveBeenCalledOnce();
    await port.discardDerived();
    expect(fake.discard).toHaveBeenCalledOnce();
    loaded.teardown();
  });

  it('fences lost, restored-unclaimed and disposed epochs before mutating WASM exports', async () => {
    const fake = resourceModule();
    const { canvas } = canvasWith(context(), context());
    const restored = vi.fn();
    const loaded = await load(fake, canvas, { onContextRestored: restored });
    const port = loaded.resourceBudget!;
    const first = await port.read();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    await expect(port.read()).rejects.toThrow(
      'Canvas resource owner unavailable',
    );
    await expect(
      port.apply({ revision: 1, targetBytes: 64 * MIB }),
    ).rejects.toThrow('Canvas resource owner unavailable');
    port.setVisible!(false);
    await expect(port.discardDerived()).rejects.toThrow(
      'Canvas resource owner unavailable',
    );
    expect(fake.read).not.toHaveBeenCalled();
    expect(fake.set).not.toHaveBeenCalled();
    expect(fake.discard).not.toHaveBeenCalled();
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(restored).toHaveBeenCalledWith(true);
    await expect(
      port.apply({ revision: 1, targetBytes: 64 * MIB }),
    ).rejects.toThrow('Canvas resource owner unavailable');
    expect(fake.set).not.toHaveBeenCalled();
    const returned = await port.read();
    expect(returned.hostInstance).not.toBe(first.hostInstance);
    expect(fake.claim).toHaveBeenCalledTimes(2);
    await port.apply({ revision: 1, targetBytes: 64 * MIB });
    loaded.teardown();
    const before = [
      fake.claim.mock.calls.length,
      fake.read.mock.calls.length,
      fake.set.mock.calls.length,
      fake.discard.mock.calls.length,
    ];
    await expect(port.read()).rejects.toThrow(
      'Canvas resource owner unavailable',
    );
    await expect(
      port.apply({ revision: 2, targetBytes: 32 * MIB }),
    ).rejects.toThrow('Canvas resource owner unavailable');
    await expect(port.discardDerived()).rejects.toThrow(
      'Canvas resource owner unavailable',
    );
    expect([
      fake.claim.mock.calls.length,
      fake.read.mock.calls.length,
      fake.set.mock.calls.length,
      fake.discard.mock.calls.length,
    ]).toEqual(before);
  });
});

it('reads normalized colors and detached pixel regions through the renderer host', async () => {
  const fake = fakeModule();
  const { canvas } = canvasWith(context());
  fake.module.HEAPU8.set([255, 128, 0, 64, 0, 255, 128, 255], 256);
  vi.mocked(fake.module._sample_pixels).mockReturnValue(256);
  vi.mocked(fake.module._sample_pixels_len)
    .mockReturnValueOnce(4)
    .mockReturnValue(8);
  const host = await load(fake, canvas);
  expect(host.samplePixel(12, 34)).toEqual({
    r: 1,
    g: 128 / 255,
    b: 0,
    a: 64 / 255,
  });
  const region = host.sampleRegion(12, 34, 2, 1);
  expect(region).toEqual(new Uint8Array([255, 128, 0, 64, 0, 255, 128, 255]));
  fake.module.HEAPU8.fill(0, 256, 264);
  expect(region?.[0]).toBe(255);
  expect(fake.module._sample_pixels).toHaveBeenLastCalledWith(12, 34, 2, 1);
  host.teardown();
});

describe('animation resource ABI', () => {
  it('rejects a stale module before acquiring WebGL', async () => {
    const fake = fakeModule();
    Reflect.deleteProperty(fake.module, '_register_animation_clip');
    const { canvas, getContext } = canvasWith(context());
    await expect(load(fake, canvas)).rejects.toThrow('animation resource ABI');
    expect(getContext).not.toHaveBeenCalled();
  });
  it('falls back to host sampling with an older instance decoder', async () => {
    const fake = fakeModule();
    Reflect.deleteProperty(
      fake.module,
      '_supports_animation_instance_transitions',
    );
    const loaded = await load(fake, canvasWith(context()).canvas);
    expect(loaded.supportsAnimationInstanceTransitions).toBe(false);
    loaded.teardown();
  });
  it('keeps frame growth host-sampled when only instance tracks are supported', async () => {
    const fake = fakeModule();
    Reflect.deleteProperty(fake.module, '_supports_frame_growth');
    const loaded = await load(fake, canvasWith(context()).canvas);
    expect(loaded.supportsAnimationInstanceTransitions).toBe(true);
    expect(loaded.supportsFrameGrowth).toBe(false);
    loaded.teardown();
  });
  it('draws followed instances at their sent quad with an older decoder', async () => {
    const fake = fakeModule();
    Reflect.deleteProperty(fake.module, '_supports_animation_follow');
    const loaded = await load(fake, canvasWith(context()).canvas);
    expect(loaded.supportsFrameGrowth).toBe(true);
    expect(loaded.supportsAnimationFollow).toBe(false);
    loaded.teardown();
  });
  it('copies animation bytes, invokes the export and releases heap memory', async () => {
    const fake = fakeModule();
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);
    expect(loaded.supportsAnimationInstanceTransitions).toBe(true);
    expect(loaded.supportsFrameGrowth).toBe(true);
    expect(loaded.supportsAnimationFollow).toBe(true);
    loaded.registerAnimationClip(7, new Uint8Array([1, 2, 3]));
    expect(fake.module._register_animation_clip).toHaveBeenCalledWith(
      7,
      256,
      3,
    );
    expect([...fake.module.HEAPU8.slice(256, 259)]).toEqual([1, 2, 3]);
    expect(fake.module._free).toHaveBeenCalledWith(256);
    loaded.teardown();
  });
});

it('sleeps animation demand while resource-inactive or context-lost', async () => {
  const fake = resourceModule();
  fake.module._needs_animation_frame.mockReturnValue(1);
  const { canvas } = canvasWith(context());
  const loaded = await load(fake, canvas);
  expect(loaded.needsAnimationFrame()).toBe(true);
  loaded.resourceBudget!.setVisible!(false);
  expect(loaded.needsAnimationFrame()).toBe(false);
  loaded.resourceBudget!.setVisible!(true);
  expect(loaded.needsAnimationFrame()).toBe(true);
  canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  expect(loaded.needsAnimationFrame()).toBe(false);
  loaded.teardown();
});

describe('loadRenderCore program-definition channel', () => {
  it('copies a registration payload onto the heap, registers it, and frees it', async () => {
    const fake = fakeModule();
    const seen: number[][] = [];
    const register = vi.fn((ptr: number, len: number) => {
      seen.push([...fake.module.HEAPU8.slice(ptr, ptr + len)]);
      return 0;
    });
    const unregister = vi.fn();
    Object.assign(fake.module, {
      _register_program: register,
      _unregister_program: unregister,
    });
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);

    expect(loaded.registerProgram!(new Uint8Array([7, 0, 0, 0, 1, 0]))).toBe(0);
    loaded.unregisterProgram!(7);

    expect(register).toHaveBeenCalledWith(256, 6);
    expect(seen).toEqual([[7, 0, 0, 0, 1, 0]]);
    expect(fake.module._free).toHaveBeenCalledWith(256);
    expect(unregister).toHaveBeenCalledWith(7);
    loaded.teardown();
  });

  it('answers the status and drains the store diagnostics', async () => {
    const fake = fakeModule();
    const json = new TextEncoder().encode(
      '[{"wireId":7,"message":"error: bad"},{"wireId":"x","message":1}]',
    );
    Object.assign(fake.module, {
      _register_program: vi.fn(() => 2),
      _unregister_program: vi.fn(),
      _take_program_diagnostics: vi.fn(() => {
        fake.module.HEAPU8.set(json, 512);
        return 512;
      }),
      _program_diagnostics_len: vi.fn(() => json.length),
    });
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);

    expect(loaded.registerProgram!(new Uint8Array([7, 0, 0, 0]))).toBe(2);
    expect(loaded.takeProgramDiagnostics!()).toEqual([
      { wireId: 7, message: 'error: bad' },
    ]);
    loaded.teardown();
  });

  it('offers no program or pointer channel on a module built before programs', async () => {
    const fake = fakeModule();
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);

    expect(loaded.registerProgram).toBeUndefined();
    expect(loaded.unregisterProgram).toBeUndefined();
    expect(loaded.setProgramPointer).toBeUndefined();
    expect(loaded.programPointerLive).toBeUndefined();
    loaded.teardown();
  });
});

describe('loadRenderCore program-pointer channel', () => {
  it('forwards the world pointer and reads whether a pointer program may be live', async () => {
    const fake = fakeModule();
    const set = vi.fn();
    let live = 0;
    Object.assign(fake.module, {
      _set_program_pointer: set,
      // The same predicate the native reply carries: counted OR unsettled.
      _program_pointer_maybe_live: () => live,
    });
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);

    loaded.setProgramPointer!(12.5, -3, 3);
    expect(set).toHaveBeenCalledWith(12.5, -3, 3);
    expect(loaded.programPointerLive!()).toBe(false);
    live = 1;
    expect(loaded.programPointerLive!()).toBe(true);
    loaded.teardown();
  });
});

describe('loadRenderCore image preparation worker', () => {
  function withPreparation(fake: FakeModule) {
    const order: string[] = [];
    const exports = {
      _raster_prep_enable_remote: vi.fn(),
      _raster_prep_job_words: vi.fn(() => 16),
      _raster_prep_take_jobs: vi.fn(() => {
        order.push('take-jobs');
        return 512;
      }),
      _raster_prep_jobs_len: vi.fn(() => 0),
      _raster_prep_take_retired: vi.fn(() => 512),
      _raster_prep_retired_len: vi.fn(() => 0),
      _raster_prep_answer_buffer: vi.fn(() => 512),
      _raster_prep_complete: vi.fn(),
      _raster_prep_abandon: vi.fn(),
      _raster_prep_finish_here: vi.fn(),
    };
    Object.assign(fake.module, exports);
    const render = fake.module._render as unknown as ReturnType<typeof vi.fn>;
    render.mockImplementation(() => {
      order.push('render');
      return 0;
    });
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null as ((event: Event) => void) | null,
      postMessage: vi.fn(),
      terminate: vi.fn(),
    };
    return { exports, order, worker };
  }

  it('hands images to the worker after each frame, and inline once it is given up', async () => {
    const fake = fakeModule();
    const { exports, order, worker } = withPreparation(fake);
    const { canvas } = canvasWith(context());
    createModule.mockResolvedValueOnce(fake.module);
    const loaded = await loadRenderCore(
      canvas,
      {},
      { imagePreparationWorker: () => worker },
    );

    expect(exports._raster_prep_enable_remote).toHaveBeenCalledWith(1);
    expect(loaded.preparesImagesOffThread).toBe(true);
    order.length = 0;
    loaded.render(0, 8);
    expect(order).toEqual(['render', 'take-jobs']);
    loaded.finishImagePreparation?.();
    expect(exports._raster_prep_finish_here).toHaveBeenCalledOnce();

    worker.onmessage?.({ data: { type: 'broken' } } as MessageEvent);
    expect(loaded.preparesImagesOffThread).toBe(false);
    expect(exports._raster_prep_enable_remote).toHaveBeenLastCalledWith(0);
    loaded.teardown();
  });

  it('prepares inline without a worker', async () => {
    const fake = fakeModule();
    const { exports } = withPreparation(fake);
    const { canvas } = canvasWith(context());
    const loaded = await load(fake, canvas);

    expect(loaded.preparesImagesOffThread).toBe(false);
    expect(loaded.finishImagePreparation).toBeUndefined();
    expect(exports._raster_prep_enable_remote).not.toHaveBeenCalled();
    loaded.teardown();
  });
});
