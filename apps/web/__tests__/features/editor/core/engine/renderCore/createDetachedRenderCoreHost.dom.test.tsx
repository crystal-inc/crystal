import { LocalScene } from '@repo/engine';
import {
  createNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  hashCanonicalJsonValue,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import {
  createFrozenSceneResourceSource,
  createSceneRasterizer,
  sha256,
  type SceneRasterizerVariableState,
} from '@repo/renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDetachedRenderCoreHost } from '@/features/editor/core/engine/renderCore/createDetachedRenderCoreHost';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const TEST_IDENTITY = {
  rendererId: 'render-core',
  buildId: `sha256:${'d'.repeat(64)}`,
  backend: 'wasm-webgl2',
  devicePixelRatio: 1,
  colorProfile: 'srgb',
} as const;

function createTestHost(
  dependencies: Parameters<typeof createDetachedRenderCoreHost>[0] = {},
) {
  return createDetachedRenderCoreHost({ ...dependencies, identity: TEST_IDENTITY });
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => { resolve = onResolve; });
  return { promise, resolve };
}

async function flushMicrotasks(count = 10): Promise<void> {
  for (let index = 0; index < count; index++) await Promise.resolve();
}

function snapshot(rootIds: readonly string[] = ['root-b', 'root-a']): NativeSceneSnapshotV1 {
  return {
    schemaVersion: 1,
    nodes: rootIds.map((id, index) => ({
      id,
      type: index === 0 ? 'image' : 'rect',
      name: id,
      parentId: null,
      components: {
        transform: { x: index * 10, y: 0, width: 10, height: 10, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        ...(index === 0 ? { image: { src: 'hero.png', fit: 'cover' as const } } : {}),
      },
    })),
    rootIds,
  };
}

function geometrySnapshot(): NativeSceneSnapshotV1 {
  const appearance = { opacity: 1, visible: true, locked: false, blendMode: 'normal' as const };
  return {
    schemaVersion: 1,
    nodes: [
      {
        id: 'left',
        type: 'rect',
        name: 'left',
        parentId: null,
        components: {
          transform: { x: -10, y: 5, width: 4, height: 4, rotation: 0 },
          appearance,
        },
      },
      {
        id: 'right',
        type: 'frame',
        name: 'right',
        parentId: null,
        components: {
          transform: { x: 10, y: -5, width: 5, height: 5, rotation: 0 },
          appearance,
          children: { clipContent: false, layout: null },
        },
      },
      {
        id: 'child',
        type: 'rect',
        name: 'child',
        parentId: 'right',
        components: {
          transform: { x: 8, y: 3, width: 4, height: 4, rotation: 0 },
          appearance,
        },
      },
      {
        id: 'overlap',
        type: 'rect',
        name: 'overlap',
        parentId: null,
        components: {
          transform: { x: 12.25, y: -4.25, width: 3, height: 3, rotation: 0 },
          appearance: { ...appearance, blendMode: 'multiply' },
        },
      },
    ],
    rootIds: ['left', 'right', 'overlap'],
  };
}

function resources(overrides: Partial<NativeSceneResourceBundleV1> = {}): NativeSceneResourceBundleV1 {
  return createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [{
      id: 'inter-regular',
      family: 'Inter',
      weight: 400,
      style: 'normal',
      bytes: [1, 2, 3, 4],
    }],
    images: [{
      id: 'hero.png',
      mimeType: 'image/png',
      width: 1,
      height: 1,
      bytes: [9, 8, 7, 6],
    }],
    variableSets: [{
      id: 'theme',
      name: 'Theme',
      variables: {
        brand: { name: 'Brand', type: 'color', value: { type: 'color', source: '#ff0000' } },
      },
    }],
    variableModes: [{
      id: 'dark',
      name: 'Dark',
      group: 'theme',
      selectedSets: [{ setId: 'theme', status: 'enabled' }],
    }],
    variableCollections: [{ id: 'appearance', name: 'Appearance', modeIds: ['dark'] }],
    activeVariableModes: [{ collectionId: 'appearance', modeId: 'dark' }],
    ...overrides,
  });
}

function variableState(bundle: NativeSceneResourceBundleV1): SceneRasterizerVariableState {
  return {
    variableSets: bundle.variableSets,
    variableModes: bundle.variableModes,
    variableCollections: bundle.variableCollections,
    activeVariableModes: bundle.activeVariableModes,
  };
}

interface ExactWorldBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function recordingCore(
  rootBytes: Readonly<Record<number, Uint8Array>> = {},
  rootBounds: Readonly<Record<number, ExactWorldBounds>> = {},
) {
  const heap = new Uint8Array(1_024);
  let exportLength = 0;
  let exportBounds: ExactWorldBounds = { x: 0, y: 0, width: 1, height: 1 };
  const calls = {
    applyDeltas: vi.fn(() => 0),
    registerFont: vi.fn(),
    registerAsset: vi.fn(),
    exportNode: vi.fn((id: number, scale: number, format: number, quality: number, contentsOnly: number) => {
      const bytes = rootBytes[id] ?? Uint8Array.from([id, scale, format, quality, contentsOnly]);
      exportBounds = rootBounds[id] ?? { x: id * 10, y: 0, width: 1, height: 1 };
      exportLength = bytes.length;
      heap.set(bytes, 128);
      return 128;
    }),
    teardown: vi.fn(),
  };
  return {
    calls,
    core: {
      applyDeltas: calls.applyDeltas,
      registerFont: calls.registerFont,
      registerAsset: calls.registerAsset,
      rasterExport: {
        HEAPU8: heap,
        _export_node: calls.exportNode,
        _export_node_len: () => exportLength,
        _export_node_bounds_x: () => exportBounds.x,
        _export_node_bounds_y: () => exportBounds.y,
        _export_node_bounds_w: () => exportBounds.width,
        _export_node_bounds_h: () => exportBounds.height,
      },
      teardown: calls.teardown,
    },
  };
}

function detachedCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  expect(canvas.isConnected).toBe(false);
  return canvas;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createDetachedRenderCoreHost', () => {
  it('requires a real immutable build identity', () => {
    expect(() => createDetachedRenderCoreHost()).toThrow('buildId');
    expect(() => createDetachedRenderCoreHost({
      identity: { ...TEST_IDENTITY, buildId: 'test-build' },
    })).toThrow('buildId');
  });

  it('creates one isolated loaded host per render and registers only exact frozen bytes', async () => {
    const loaded: ReturnType<typeof recordingCore>[] = [];
    const canvases: HTMLCanvasElement[] = [];
    const factory = createTestHost({
      load: async (canvas) => {
        expect(canvas.isConnected).toBe(false);
        const next = recordingCore();
        loaded.push(next);
        return next.core;
      },
      createCanvas: () => {
        const canvas = detachedCanvas();
        canvases.push(canvas);
        return canvas;
      },
      composePng: async ({ options }) => ({
        pngBytes: PNG,
        width: options.width * options.scale,
        height: options.height * options.scale,
        diagnostics: [],
      }),
    });
    const graph = decodeNativeSceneSnapshot(snapshot());
    const first = await factory.create(graph, new AbortController().signal);
    const second = await factory.create(graph, new AbortController().signal);
    const bundle = resources();
    const source = createFrozenSceneResourceSource(bundle);

    await first.registerResources(source, variableState(bundle), new AbortController().signal);

    expect(loaded).toHaveLength(2);
    expect(canvases).toHaveLength(2);
    expect(canvases.every((canvas) => !canvas.isConnected)).toBe(true);
    expect(loaded[0]!.calls.applyDeltas).toHaveBeenCalledTimes(1);
    expect(loaded[1]!.calls.applyDeltas).toHaveBeenCalledTimes(1);
    expect(loaded[0]!.calls.registerFont).toHaveBeenCalledWith(
      expect.any(Number),
      new Uint8Array([1, 2, 3, 4]),
      { weight: 400, italic: false },
    );
    expect(loaded[0]!.calls.registerAsset).toHaveBeenCalledWith(
      expect.any(Number),
      new Uint8Array([9, 8, 7, 6]),
    );
    expect(loaded[1]!.calls.registerFont).not.toHaveBeenCalled();
    expect(loaded[1]!.calls.registerAsset).not.toHaveBeenCalled();
    expect(first.metadata).toEqual({
      backend: 'wasm-webgl2',
      devicePixelRatio: 1,
      colorProfile: 'srgb',
      resourceTrace: [
        {
          resourceKind: 'font',
          id: 'inter-regular',
          byteLength: 4,
          sha256: await sha256(new Uint8Array([1, 2, 3, 4])),
        },
        {
          resourceKind: 'image',
          id: 'hero.png',
          byteLength: 4,
          sha256: await sha256(new Uint8Array([9, 8, 7, 6])),
        },
      ],
      variableStateHash: hashCanonicalJsonValue(variableState(bundle)),
      activeVariableModes: [{ collectionId: 'appearance', modeId: 'dark' }],
    });

    await first.dispose();
    await second.dispose();
    graph.destroy();
    expect(loaded[0]!.calls.teardown).toHaveBeenCalledTimes(1);
    expect(loaded[1]!.calls.teardown).toHaveBeenCalledTimes(1);
  });

  it('uses product root export semantics and composes roots in request order', async () => {
    const loaded = recordingCore({ 1: new Uint8Array([11]), 2: new Uint8Array([22]) });
    const composePng = vi.fn(async ({ roots, options }) => {
      expect(roots.map(({ rootId, pngBytes }) => ({ rootId, pngBytes: [...pngBytes] }))).toEqual([
        { rootId: 'root-b', pngBytes: [11] },
        { rootId: 'root-a', pngBytes: [22] },
      ]);
      expect(options).toEqual({
        scale: 2,
        width: 20,
        height: 10,
        contentsOnly: false,
        background: { kind: 'solid', rgba: 0x11223344 },
        maxOutputBytes: 64,
      });
      return { pngBytes: PNG, width: 40, height: 20, diagnostics: [] };
    });
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas: detachedCanvas,
      composePng,
    });
    const graph = decodeNativeSceneSnapshot(snapshot());
    const signal = new AbortController().signal;
    const session = await factory.create(graph, signal);
    const options = {
      scale: 2,
      width: 20,
      height: 10,
      contentsOnly: false,
      background: { kind: 'solid' as const, rgba: 0x11223344 },
    };
    const first = await session.exportRoot({ graph, rootId: 'root-b', options, signal });
    const second = await session.exportRoot({ graph, rootId: 'root-a', options, signal });
    const result = await session.encodePng([
      { rootId: 'root-b', ...first },
      { rootId: 'root-a', ...second },
    ], { ...options, maxOutputBytes: 64 }, signal);

    expect(loaded.calls.exportNode).toHaveBeenNthCalledWith(1, 1, 2, 0, 90, 0);
    expect(loaded.calls.exportNode).toHaveBeenNthCalledWith(2, 2, 2, 0, 90, 0);
    expect(composePng).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ pngBytes: PNG, width: 40, height: 20, diagnostics: [] });

    await session.dispose();
    graph.destroy();
  });

  it('rejects an injected encoder result before publishing bytes over maxOutputBytes', async () => {
    const loaded = recordingCore();
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas: detachedCanvas,
      composePng: async () => ({
        pngBytes: new Uint8Array(9),
        width: 1,
        height: 1,
        diagnostics: [],
      }),
    });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));
    const signal = new AbortController().signal;
    const session = await factory.create(graph, signal);
    const options = {
      scale: 1,
      width: 1,
      height: 1,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 8,
    };
    const exported = await session.exportRoot({ graph, rootId: 'root-a', options, signal });

    await expect(session.encodePng([
      { rootId: 'root-a', ...exported },
    ], options, signal)).rejects.toThrow('maxOutputBytes');

    await session.dispose();
    graph.destroy();
  });

  it('default-composes product root PNGs once in ordered back-to-front order on a detached canvas', async () => {
    const loaded = recordingCore({ 1: new Uint8Array([11]), 2: new Uint8Array([22]) });
    const canvases: HTMLCanvasElement[] = [];
    const draws: string[] = [];
    const closed: string[] = [];
    let encodedSize: { width: number; height: number } | undefined;
    const context = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: '',
      drawImage: vi.fn((bitmap: { label: string }) => { draws.push(bitmap.label); }),
    };
    const createCanvas = (): HTMLCanvasElement => {
      const canvas = detachedCanvas();
      canvases.push(canvas);
      if (canvases.length > 1) {
        Object.defineProperty(canvas, 'getContext', { value: () => context });
        Object.defineProperty(canvas, 'toBlob', {
          value: (callback: BlobCallback) => {
            encodedSize = { width: canvas.width, height: canvas.height };
            callback({
              size: PNG.byteLength,
              arrayBuffer: async () => Uint8Array.from(PNG).buffer,
            } as Blob);
          },
        });
      }
      return canvas;
    };
    let bitmapIndex = 0;
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
      const label = bitmapIndex++ === 0 ? 'root-b' : 'root-a';
      return { label, close: () => closed.push(label) } as unknown as ImageBitmap;
    }));
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas,
    });
    const graph = decodeNativeSceneSnapshot(snapshot());
    const signal = new AbortController().signal;
    const session = await factory.create(graph, signal);
    const rootOptions = {
      scale: 2,
      width: 20.2,
      height: 10.2,
      contentsOnly: true,
      background: { kind: 'solid' as const, rgba: 0x11223344 },
    };
    const first = await session.exportRoot({ graph, rootId: 'root-b', options: rootOptions, signal });
    const second = await session.exportRoot({ graph, rootId: 'root-a', options: rootOptions, signal });
    const encoded = await session.encodePng([
      { rootId: 'root-b', ...first },
      { rootId: 'root-a', ...second },
    ], { ...rootOptions, maxOutputBytes: 64 }, signal);

    expect(encodedSize).toEqual({ width: 41, height: 21 });
    expect(context.fillStyle).toBe(`rgba(17, 34, 51, ${0x44 / 255})`);
    expect(draws).toEqual(['root-b', 'root-a']);
    expect(closed).toEqual(['root-b', 'root-a']);
    expect(encoded).toEqual({ pngBytes: PNG, width: 41, height: 21, diagnostics: [] });
    expect(canvases).toHaveLength(2);
    expect(canvases.every((canvas) => !canvas.isConnected)).toBe(true);
    expect(canvases[1]!.width).toBe(0);
    expect(canvases[1]!.height).toBe(0);

    await session.dispose();
    graph.destroy();
  });

  it('closes a bitmap that resolves after compositor abort without publishing PNG bytes', async () => {
    const loaded = recordingCore({ 1: new Uint8Array([11]) });
    const canvases: HTMLCanvasElement[] = [];
    const toBlob = vi.fn();
    const context = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: '',
      drawImage: vi.fn(),
    };
    const createCanvas = (): HTMLCanvasElement => {
      const canvas = detachedCanvas();
      canvases.push(canvas);
      if (canvases.length > 1) {
        Object.defineProperty(canvas, 'getContext', { value: () => context });
        Object.defineProperty(canvas, 'toBlob', { value: toBlob });
      }
      return canvas;
    };
    const bitmap = deferred<ImageBitmap>();
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(() => bitmap.promise));
    const controller = new AbortController();
    const factory = createTestHost({ load: async () => loaded.core, createCanvas });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));
    const session = await factory.create(graph, controller.signal);
    const options = {
      scale: 1,
      width: 1,
      height: 1,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 64,
    };
    const exported = await session.exportRoot({ graph, rootId: 'root-a', options, signal: controller.signal });
    const encoding = session.encodePng([{ rootId: 'root-a', ...exported }], options, controller.signal);

    await flushMicrotasks();
    controller.abort();
    bitmap.resolve({ close } as unknown as ImageBitmap);

    await expect(encoding).rejects.toMatchObject({ name: 'AbortError' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(toBlob).not.toHaveBeenCalled();
    expect(canvases[1]).toMatchObject({ width: 0, height: 0 });

    await session.dispose();
    graph.destroy();
  });

  it('places separated and negative-position roots from exact Rust world visual bounds', async () => {
    const loaded = recordingCore({
      1: new Uint8Array([11]),
      2: new Uint8Array([22]),
    }, {
      // Deliberately differs from SceneGraph geometry: this models exact Rust
      // stroke/effect/arrowhead reach and proves the host does not approximate it.
      1: { x: -18.25, y: 4.5, width: 12, height: 12 },
      2: { x: 10, y: -5, width: 12, height: 7 },
    });
    const canvases: HTMLCanvasElement[] = [];
    const draws: Array<{ label: string; x: number; y: number; argumentCount: number }> = [];
    const context = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: '',
      drawImage: vi.fn(function (bitmap: { label: string }, x: number, y: number) {
        draws.push({ label: bitmap.label, x, y, argumentCount: arguments.length });
      }),
    };
    const createCanvas = (): HTMLCanvasElement => {
      const canvas = detachedCanvas();
      canvases.push(canvas);
      if (canvases.length > 1) {
        Object.defineProperty(canvas, 'getContext', { value: () => context });
        Object.defineProperty(canvas, 'toBlob', {
          value: (callback: BlobCallback) => callback({
            size: PNG.byteLength,
            arrayBuffer: async () => Uint8Array.from(PNG).buffer,
          } as Blob),
        });
      }
      return canvas;
    };
    const labels = ['left', 'right'];
    let bitmapIndex = 0;
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({
      label: labels[bitmapIndex++]!,
      close: vi.fn(),
    }) as unknown as ImageBitmap));
    const factory = createTestHost({ load: async () => loaded.core, createCanvas });
    const graph = decodeNativeSceneSnapshot(geometrySnapshot());
    const signal = new AbortController().signal;
    const session = await factory.create(graph, signal);
    const options = {
      scale: 2,
      width: 32,
      height: 14,
      contentsOnly: false,
      background: { kind: 'transparent' as const },
    };
    const left = await session.exportRoot({ graph, rootId: 'left', options, signal });
    const right = await session.exportRoot({ graph, rootId: 'right', options, signal });

    expect(left.value).toEqual({
      pngBytes: new Uint8Array([11]),
      worldBounds: { x: -18.25, y: 4.5, width: 12, height: 12 },
    });
    expect(right.value).toEqual({
      pngBytes: new Uint8Array([22]),
      worldBounds: { x: 10, y: -5, width: 12, height: 7 },
    });
    await session.encodePng([
      { rootId: 'left', ...left },
      { rootId: 'right', ...right },
    ], { ...options, maxOutputBytes: 64 }, signal);

    // Canvas world origin is fixed at (0, 0). Exact scaled origins preserve the
    // Rust surface's subpixel phase; negative roots are clipped, not re-based.
    expect(draws).toEqual([
      { label: 'left', x: -36.5, y: 9, argumentCount: 3 },
      { label: 'right', x: 20, y: -10, argumentCount: 3 },
    ]);

    await session.dispose();
    graph.destroy();
  });

  it('rejects overlapping normal/blend roots before lossy 2D composition', async () => {
    const loaded = recordingCore({
      2: new Uint8Array([22]),
      4: new Uint8Array([44]),
    }, {
      2: { x: 10, y: -5, width: 12, height: 7 },
      4: { x: 12, y: -4, width: 3, height: 3 },
    });
    const composePng = vi.fn(async () => ({
      pngBytes: PNG,
      width: 64,
      height: 28,
      diagnostics: [],
    }));
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas: detachedCanvas,
      composePng,
    });
    const graph = decodeNativeSceneSnapshot(geometrySnapshot());
    const signal = new AbortController().signal;
    const session = await factory.create(graph, signal);
    const options = {
      scale: 2,
      width: 32,
      height: 14,
      contentsOnly: false,
      background: { kind: 'transparent' as const },
    };
    const normal = await session.exportRoot({ graph, rootId: 'right', options, signal });
    const blended = await session.exportRoot({ graph, rootId: 'overlap', options, signal });

    await expect(session.encodePng([
      { rootId: 'right', ...normal },
      { rootId: 'overlap', ...blended },
    ], { ...options, maxOutputBytes: 64 }, signal)).rejects.toThrow(
      'Detached render-core cannot compose overlapping root exports',
    );
    expect(composePng).not.toHaveBeenCalled();

    await session.dispose();
    graph.destroy();
  });

  it('tears down a late loader result after abort without publishing a session', async () => {
    const pending = deferred<ReturnType<typeof recordingCore>['core']>();
    const factory = createTestHost({
      load: () => pending.promise,
      createCanvas: detachedCanvas,
      composePng: async () => ({ pngBytes: PNG, width: 1, height: 1, diagnostics: [] }),
    });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));
    const controller = new AbortController();
    const creation = factory.create(graph, controller.signal);

    controller.abort();
    await expect(creation).rejects.toMatchObject({ name: 'AbortError' });

    const late = recordingCore();
    pending.resolve(late.core);
    await flushMicrotasks();
    expect(late.calls.teardown).toHaveBeenCalledTimes(1);
    graph.destroy();
  });

  it('treats a teardown failure from a core that loads after abort as best-effort cleanup', async () => {
    const pending = deferred<ReturnType<typeof recordingCore>['core']>();
    const factory = createTestHost({ load: () => pending.promise, createCanvas: detachedCanvas });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));
    const controller = new AbortController();
    const creation = factory.create(graph, controller.signal);

    controller.abort();
    await expect(creation).rejects.toMatchObject({ name: 'AbortError' });

    const late = recordingCore();
    late.calls.teardown.mockImplementation(() => { throw new Error('late teardown failed'); });
    pending.resolve(late.core);
    await flushMicrotasks();

    expect(late.calls.teardown).toHaveBeenCalledTimes(1);
    graph.destroy();
  });

  it('preserves cancellation and resets the host canvas when abort-after-load teardown throws', async () => {
    const controller = new AbortController();
    const removeEventListener = controller.signal.removeEventListener.bind(controller.signal);
    vi.spyOn(controller.signal, 'removeEventListener').mockImplementation((...args) => {
      removeEventListener(...args);
      controller.abort();
    });
    const loaded = recordingCore();
    loaded.calls.teardown.mockImplementation(() => { throw new Error('abort teardown failed'); });
    const canvas = detachedCanvas();
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas: () => canvas,
    });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));

    await expect(factory.create(graph, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(loaded.calls.teardown).toHaveBeenCalledTimes(1);
    expect(canvas).toMatchObject({ width: 0, height: 0 });
    graph.destroy();
  });

  it('attempts every session cleanup and preserves the first cleanup error', async () => {
    const serializerError = new Error('serializer cleanup failed');
    const unsubscribe = vi.fn(() => { throw serializerError; });
    vi.spyOn(LocalScene.prototype, 'subscribe').mockReturnValue(unsubscribe);
    const loaded = recordingCore();
    loaded.calls.teardown.mockImplementation(() => { throw new Error('core cleanup failed'); });
    const canvas = detachedCanvas();
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas: () => canvas,
    });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));
    const session = await factory.create(graph, new AbortController().signal);

    expect(() => session.dispose()).toThrow(serializerError);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(loaded.calls.teardown).toHaveBeenCalledTimes(1);
    expect(canvas).toMatchObject({ width: 0, height: 0 });
    graph.destroy();
  });

  it('never publishes an encoder result after disposal', async () => {
    const loaded = recordingCore();
    const pending = deferred<{ pngBytes: Uint8Array; width: number; height: number; diagnostics: [] }>();
    const factory = createTestHost({
      load: async () => loaded.core,
      createCanvas: detachedCanvas,
      composePng: () => pending.promise,
    });
    const graph = decodeNativeSceneSnapshot(snapshot(['root-a']));
    const signal = new AbortController().signal;
    const session = await factory.create(graph, signal);
    const options = {
      scale: 1,
      width: 1,
      height: 1,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 64,
    };
    const exported = await session.exportRoot({ graph, rootId: 'root-a', options, signal });
    const encoding = session.encodePng([{ rootId: 'root-a', ...exported }], options, signal);

    await session.dispose();
    pending.resolve({ pngBytes: PNG, width: 1, height: 1, diagnostics: [] });
    await expect(encoding).rejects.toThrow('disposed');
    expect(loaded.calls.teardown).toHaveBeenCalledTimes(1);
    graph.destroy();
  });

  it.each(['success', 'error', 'abort'] as const)(
    'is disposed by the rasterizer after %s',
    async (outcome) => {
      const loaded = recordingCore();
      const pending = deferred<{ pngBytes: Uint8Array; width: number; height: number; diagnostics: [] }>();
      const controller = new AbortController();
      const factory = createTestHost({
        load: async () => loaded.core,
        createCanvas: detachedCanvas,
        composePng: outcome === 'success'
          ? async () => ({ pngBytes: PNG, width: 1, height: 1, diagnostics: [] })
          : outcome === 'error'
            ? async () => { throw new Error('encode failed'); }
            : () => pending.promise,
      });
      const rasterizer = createSceneRasterizer({ hostFactory: factory });
      const bundle = resources({ fonts: [] });
      const resultPromise = rasterizer.rasterize({
        snapshot: snapshot(['root-a']),
        resources: bundle,
        options: {
          scale: 1,
          width: 1,
          height: 1,
          contentsOnly: true,
          background: { kind: 'transparent' },
          maxOutputBytes: 64,
        },
        signal: controller.signal,
      });
      if (outcome === 'abort') {
        await flushMicrotasks();
        controller.abort();
      }
      const result = await resultPromise;

      expect(result.ok).toBe(outcome === 'success');
      expect(loaded.calls.teardown).toHaveBeenCalledTimes(1);
      if (outcome === 'abort') pending.resolve({ pngBytes: PNG, width: 1, height: 1, diagnostics: [] });
    },
  );
});
