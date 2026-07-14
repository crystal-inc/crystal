import {
  createNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  type NativeSceneNodeSnapshot,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSceneRasterizer,
  type SceneRasterizerHostFactory,
  type SceneRasterizerHostSession,
} from '../../src/render-core/createSceneRasterizer';
import { sha256 } from '../../src/render-core/sha256';
import { CANDIDATE_RENDER_LIMITS } from '../../src/render-core/candidateRenderLimits';
import type {
  SceneRasterizerRequest,
  SceneRasterizerRootExport,
} from '../../src/render-core/SceneRasterizer';

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const HASH = `sha256:${'a'.repeat(64)}`;
const HOST_METADATA = {
  backend: 'wasm-webgl2',
  devicePixelRatio: 1,
  colorProfile: 'srgb',
  resourceTrace: [{
    resourceKind: 'image' as const,
    id: 'hero.png',
    byteLength: 3,
    sha256: `sha256:${'b'.repeat(64)}`,
  }],
  variableStateHash: `sha256:${'c'.repeat(64)}`,
  activeVariableModes: [],
};

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(count = 20): Promise<void> {
  for (let index = 0; index < count; index++) await Promise.resolve();
}

function node(
  id: string,
  components: Partial<NativeSceneNodeSnapshot['components']> = {},
): NativeSceneNodeSnapshot {
  return {
    id,
    type: components.image ? 'image' : 'rect',
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      ...components,
    },
  };
}

function snapshot(rootIds: readonly string[] = ['root-b', 'root-a']): NativeSceneSnapshotV1 {
  return {
    schemaVersion: 1,
    nodes: rootIds.map((id, index) => node(
      id,
      index === 0
        ? {
            image: { src: 'hero.png', fit: 'cover' },
            valueSources: { sources: { fill: { source: '{brand}' } } },
          }
        : {},
    )),
    rootIds,
  };
}

function resources() {
  return createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [],
    images: [{ id: 'hero.png', mimeType: 'image/png', width: 1, height: 1, bytes: [9, 8, 7] }],
    variableSets: [{
      id: 'theme',
      name: 'Theme',
      variables: {
        brand: { name: 'Brand', type: 'color', value: { type: 'color', source: '#ff0000' } },
      },
    }],
    variableModes: [],
    variableCollections: [],
    activeVariableModes: [],
  });
}

function request(overrides: Partial<SceneRasterizerRequest> = {}): SceneRasterizerRequest {
  return {
    snapshot: snapshot(),
    resources: resources(),
    options: {
      scale: 2,
      width: 20,
      height: 10,
      contentsOnly: true,
      background: { kind: 'solid', rgba: 0x11223344 },
      maxOutputBytes: 1024,
    },
    timeoutMs: 1_000,
    ...overrides,
  };
}

function successfulFactory(
  events: string[] = [],
  encodedBytes: Uint8Array = PNG,
): { factory: SceneRasterizerHostFactory; session: SceneRasterizerHostSession } {
  const session: SceneRasterizerHostSession = {
    rendererId: 'render-core',
    buildId: 'build-1',
    metadata: HOST_METADATA,
    registerResources: async (source, variables) => {
      events.push('register');
      expect(source.kind).toBe('frozen');
      expect(source.listAssets()).toEqual([
        { id: 'hero.png', bytes: new Uint8Array([9, 8, 7]) },
      ]);
      expect(variables.variableSets.map(({ id }) => id)).toEqual(['theme']);
      return [];
    },
    exportRoot: async ({ graph, rootId, options }) => {
      events.push(`export:${rootId}`);
      expect(graph.getNode(rootId)?.id).toBe(rootId);
      expect(options).toEqual({
        scale: 2,
        width: 20,
        height: 10,
        contentsOnly: true,
        background: { kind: 'solid', rgba: 0x11223344 },
      });
      return { value: rootId, diagnostics: [] };
    },
    encodePng: async (roots, options) => {
      events.push(`encode:${roots.map(({ rootId }) => rootId).join(',')}`);
      expect(roots.map(({ rootId }) => rootId)).toEqual(['root-b', 'root-a']);
      expect(roots.map(({ value }) => value)).toEqual(['root-b', 'root-a']);
      expect(options).toEqual({
        scale: 2,
        width: 20,
        height: 10,
        contentsOnly: true,
        background: { kind: 'solid', rgba: 0x11223344 },
        maxOutputBytes: 1024,
      });
      return { pngBytes: encodedBytes, width: 40, height: 20, diagnostics: [] };
    },
    dispose: async () => { events.push('dispose-host'); },
  };
  return {
    session,
    factory: {
      create: async (graph) => {
        events.push('create-host');
        expect(graph.getRootIds()).toEqual(expect.arrayContaining(['root-a', 'root-b']));
        return session;
      },
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('sha256', () => {
  it('hashes exact bytes to lowercase prefixed SHA-256 without mutation', async () => {
    const bytes = new TextEncoder().encode('abc');
    const before = Uint8Array.from(bytes);

    await expect(sha256(bytes)).resolves.toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect([...bytes]).toEqual([...before]);
  });
});

describe('createSceneRasterizer', () => {
  it('runs the isolated lifecycle in order and hashes owned complete-request PNG bytes', async () => {
    const events: string[] = [];
    const hostBytes = Uint8Array.from(PNG);
    let hashedBytes: Uint8Array | undefined;
    let firstGraph: unknown;
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async (graph, signal) => {
          events.push('create-host');
          expect(signal.aborted).toBe(false);
          expect(graph).not.toBe(firstGraph);
          firstGraph = graph;
          return successfulFactory(events, hostBytes).session;
        },
      },
      hash: async (bytes) => {
        events.push('hash');
        hashedBytes = bytes;
        return HASH;
      },
    });
    const input = request();
    const before = JSON.stringify(input);

    const first = await rasterizer.rasterize(input);
    const second = await rasterizer.rasterize(input);

    expect(first).toMatchObject({
      ok: true,
      artifact: {
        sha256: HASH,
        width: 40,
        height: 20,
        rendererId: 'render-core',
        buildId: 'build-1',
        metadata: HOST_METADATA,
        rootIds: ['root-b', 'root-a'],
        options: input.options,
      },
    });
    expect(second).toEqual(first);
    expect(events).toEqual([
      'create-host', 'register', 'export:root-b', 'export:root-a',
      'encode:root-b,root-a', 'hash', 'dispose-host',
      'create-host', 'register', 'export:root-b', 'export:root-a',
      'encode:root-b,root-a', 'hash', 'dispose-host',
    ]);
    expect(JSON.stringify(input)).toBe(before);
    if (!first.ok) return;
    expect(first.artifact.pngBytes).not.toBe(hostBytes);
    expect(hashedBytes).not.toBe(hostBytes);
    expect(first.artifact.pngBytes).toEqual(hashedBytes);
    hostBytes[0] = 0;
    expect(first.artifact.pngBytes[0]).toBe(137);
  });

  it('preflights before decoding or allocating a host', async () => {
    const decode = vi.fn();
    const create = vi.fn();
    const rasterizer = createSceneRasterizer({
      hostFactory: { create },
      decodeSnapshot: decode,
    });

    const result = await rasterizer.rasterize(request({
      snapshot: { ...snapshot(), rootIds: [] },
    }));

    expect(result).toMatchObject({ ok: false, errors: [{ code: 'invalid-root' }] });
    expect(decode).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('preflights scale-adjusted output limits before decoding or allocating a host', async () => {
    const decode = vi.fn();
    const create = vi.fn();
    const rasterizer = createSceneRasterizer({
      hostFactory: { create },
      decodeSnapshot: decode,
    });

    const result = await rasterizer.rasterize(request({
      options: {
        ...request().options,
        scale: 8,
        width: 4_096,
        height: 4_096,
      },
    }));

    expect(result).toMatchObject({ ok: false, errors: [{ code: 'limit-exceeded' }] });
    expect(decode).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('returns preflight resource diagnostics without consulting fallback registries', async () => {
    const seenAssets: string[][] = [];
    const { session } = successfulFactory();
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          registerResources: async (source) => {
            seenAssets.push(source.listAssets().map(({ id }) => id));
            return [];
          },
        }),
      },
      hash: async () => HASH,
    });
    const input = request({
      snapshot: {
        ...snapshot(['root-b', 'root-a']),
        nodes: [
          node('root-b', { image: { src: 'missing.png', fit: 'cover' } }),
          node('root-a'),
        ],
      },
    });

    const result = await rasterizer.rasterize(input);

    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'missing-resource', resourceKind: 'image', id: 'missing.png',
    }));
    expect(seenAssets).toEqual([[]]);
  });

  it.each([
    ['host creation', 'create'],
    ['resource registration', 'register'],
    ['root export', 'export'],
    ['PNG encode', 'encode'],
    ['hash', 'hash'],
  ] as const)('disposes every allocated boundary when %s fails', async (_label, failure) => {
    const events: string[] = [];
    const { session } = successfulFactory(events);
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => {
          events.push('create-host');
          if (failure === 'create') throw new Error('create failed');
          return {
            ...session,
            registerResources: async (...args) => {
              if (failure === 'register') throw new Error('register failed');
              return session.registerResources(...args);
            },
            exportRoot: async (...args) => {
              if (failure === 'export') throw new Error('export failed');
              return session.exportRoot(...args);
            },
            encodePng: async (...args) => {
              if (failure === 'encode') throw new Error('encode failed');
              return session.encodePng(...args);
            },
          };
        },
      },
      hash: async () => {
        if (failure === 'hash') throw new Error('hash failed');
        return HASH;
      },
    });

    const result = await rasterizer.rasterize(request());

    expect(result).toMatchObject({ ok: false, errors: [{ code: 'host-error' }] });
    expect(events.filter((event) => event === 'dispose-host')).toHaveLength(failure === 'create' ? 0 : 1);
  });

  it('rejects oversized output, invalid dimensions, and host-owned hash claims', async () => {
    const cases = [
      { encoded: { pngBytes: new Uint8Array(), width: 1, height: 1 }, code: 'host-error' },
      { encoded: { pngBytes: new Uint8Array(1025), width: 1, height: 1 }, code: 'limit-exceeded' },
      { encoded: { pngBytes: PNG, width: 0, height: 1 }, code: 'host-error' },
      { encoded: { pngBytes: PNG, width: 1, height: 1, sha256: HASH }, code: 'host-error' },
    ] as const;
    for (const { encoded, code } of cases) {
      const { session } = successfulFactory();
      const rasterizer = createSceneRasterizer({
        hostFactory: {
          create: async () => ({ ...session, encodePng: async () => ({ ...encoded, diagnostics: [] }) }),
        },
      });
      const result = await rasterizer.rasterize(request());
      expect(result).toMatchObject({ ok: false, errors: [{ code }] });
    }
  });

  it('rejects oversized host bytes before making an owned copy', async () => {
    const { session } = successfulFactory();
    const oversized = new Uint8Array(1_025);
    const from = vi.spyOn(Uint8Array, 'from');
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          encodePng: async () => {
            from.mockClear();
            return { pngBytes: oversized, width: 1, height: 1, diagnostics: [] };
          },
        }),
      },
    });

    const result = await rasterizer.rasterize(request());

    expect(result).toMatchObject({ ok: false, errors: [{ code: 'limit-exceeded' }] });
    expect(from).not.toHaveBeenCalledWith(oversized);
  });

  it('uses intrinsic Uint8Array slots for size checks and copying', async () => {
    const { session } = successfulFactory();
    const oversized = new Uint8Array(1_025);
    Object.defineProperty(oversized, 'byteLength', { value: 1, enumerable: true });
    const hash = vi.fn(async () => HASH);
    const oversizedRasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          encodePng: async () => ({ pngBytes: oversized, width: 1, height: 1, diagnostics: [] }),
        }),
      },
      hash,
    });

    await expect(oversizedRasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'limit-exceeded', limit: 'maxOutputBytes' }],
    });
    expect(hash).not.toHaveBeenCalled();

    const iterableTrap = Uint8Array.from(PNG);
    Object.defineProperty(iterableTrap, Symbol.iterator, {
      value: () => { throw new Error('iterator must not run'); },
    });
    const safeCopyRasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          encodePng: async () => ({ pngBytes: iterableTrap, width: 1, height: 1, diagnostics: [] }),
        }),
      },
      hash: async () => HASH,
    });

    await expect(safeCopyRasterizer.rasterize(request())).resolves.toMatchObject({
      ok: true,
      artifact: { pngBytes: PNG },
    });

    const proxyRasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          encodePng: async () => ({
            pngBytes: new Proxy(Uint8Array.from(PNG), {}),
            width: 1,
            height: 1,
            diagnostics: [],
          }),
        }),
      },
      hash: async () => HASH,
    });

    await expect(proxyRasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'host-error' }],
    });
  });

  it.each(['rendererId', 'buildId'] as const)('rejects an empty host %s', async (field) => {
    const { session } = successfulFactory();
    const rasterizer = createSceneRasterizer({
      hostFactory: { create: async () => ({ ...session, [field]: '' }) },
      hash: async () => HASH,
    });

    await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false, errors: [{ code: 'host-error' }],
    });
  });

  it('cancels an in-flight export, disposes immediately, and ignores late completion', async () => {
    const controller = new AbortController();
    const events: string[] = [];
    let resolveExport!: (value: SceneRasterizerRootExport) => void;
    const lateExport = new Promise<SceneRasterizerRootExport>((resolve) => { resolveExport = resolve; });
    const { session } = successfulFactory(events);
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({ ...session, exportRoot: async () => lateExport }),
      },
    });

    const pending = rasterizer.rasterize(request({ signal: controller.signal }));
    await vi.waitFor(() => expect(events).toContain('register'));
    controller.abort();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, errors: [{ code: 'cancelled' }] });
    expect(events).toContain('dispose-host');
    expect(events.some((event) => event.startsWith('encode:'))).toBe(false);
    resolveExport({ value: 'late', diagnostics: [] });
    await Promise.resolve();
    expect(events.some((event) => event.startsWith('encode:'))).toBe(false);
  });

  it.each(['decode', 'create'] as const)(
    'disposes a %s boundary that resolves after cancellation',
    async (stage) => {
      const controller = new AbortController();
      const graph = decodeNativeSceneSnapshot(snapshot());
      const destroy = vi.spyOn(graph, 'destroy');
      const { session } = successfulFactory();
      const dispose = vi.spyOn(session, 'dispose');
      let resolveDecode!: (value: typeof graph) => void;
      let resolveCreate!: (value: SceneRasterizerHostSession) => void;
      const decode = new Promise<typeof graph>((resolve) => { resolveDecode = resolve; });
      const create = new Promise<SceneRasterizerHostSession>((resolve) => { resolveCreate = resolve; });
      const factoryCreate = vi.fn(async () => create);
      const decodeSnapshot = vi.fn(stage === 'decode' ? async () => decode : async () => graph);
      const rasterizer = createSceneRasterizer({
        decodeSnapshot,
        hostFactory: {
          create: stage === 'create' ? factoryCreate : async () => session,
        },
      });

      const pending = rasterizer.rasterize(request({ signal: controller.signal }));
      if (stage === 'decode') await vi.waitFor(() => expect(decodeSnapshot).toHaveBeenCalledOnce());
      else await vi.waitFor(() => expect(factoryCreate).toHaveBeenCalledOnce());
      controller.abort();
      await expect(pending).resolves.toMatchObject({
        ok: false, errors: [{ code: 'cancelled' }],
      });

      if (stage === 'decode') resolveDecode(graph);
      else resolveCreate(session);
      if (stage === 'decode') await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce());
      else await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    },
  );

  it.each(['decode', 'create'] as const)(
    'handles a synchronous throw from late %s cleanup without unhandled rejection',
    async (stage) => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
      process.on('unhandledRejection', onUnhandled);
      try {
        const controller = new AbortController();
        const graph = decodeNativeSceneSnapshot(snapshot());
        const pendingDecode = deferred<typeof graph>();
        const pendingCreate = deferred<SceneRasterizerHostSession>();
        if (stage === 'decode') {
          vi.spyOn(graph, 'destroy').mockImplementation(() => { throw new Error('late destroy failed'); });
        }
        const { session } = successfulFactory();
        if (stage === 'create') {
          vi.spyOn(session, 'dispose').mockImplementation(() => { throw new Error('late dispose failed'); });
        }
        const create = vi.fn(async () => pendingCreate.promise);
        const rasterizer = createSceneRasterizer({
          decodeSnapshot: stage === 'decode' ? async () => pendingDecode.promise : async () => graph,
          hostFactory: { create: stage === 'create' ? create : async () => session },
        });

        const result = rasterizer.rasterize(request({ signal: controller.signal }));
        if (stage === 'create') await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
        controller.abort();
        await expect(result).resolves.toMatchObject({ ok: false, errors: [{ code: 'cancelled' }] });
        if (stage === 'decode') pendingDecode.resolve(graph);
        else pendingCreate.resolve(session);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    },
  );

  it('settles cancellation while disposal hangs and handles its late rejection', async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    const hangingDispose = deferred<void>();
    try {
      const { session } = successfulFactory();
      const dispose = vi.fn(async () => hangingDispose.promise);
      const rasterizer = createSceneRasterizer({
        hostFactory: { create: async () => ({ ...session, dispose }) },
        hash: async () => HASH,
      });
      let result: Awaited<ReturnType<typeof rasterizer.rasterize>> | undefined;
      const pending = rasterizer.rasterize(request({ timeoutMs: 5 }));
      void pending.then((value) => { result = value; });
      await vi.advanceTimersByTimeAsync(0);
      await flushMicrotasks(100);
      expect(dispose).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(5);
      await flushMicrotasks();
      try {
        expect(result).toMatchObject({ ok: false, errors: [{ code: 'timeout', timeoutMs: 5 }] });
        expect(dispose).toHaveBeenCalledOnce();
      } finally {
        hangingDispose.reject(new Error('late cleanup rejection'));
        await flushMicrotasks();
        await pending;
      }
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('awaits normal cleanup and converts its failure to host-error', async () => {
    const { session } = successfulFactory();
    const cleanup = deferred<void>();
    const rasterizer = createSceneRasterizer({
      hostFactory: { create: async () => ({ ...session, dispose: async () => cleanup.promise }) },
      hash: async () => HASH,
    });
    let result: Awaited<ReturnType<typeof rasterizer.rasterize>> | undefined;
    const pending = rasterizer.rasterize(request());
    void pending.then((value) => { result = value; });
    await flushMicrotasks();
    expect(result).toBeUndefined();

    cleanup.reject(new Error('cleanup failed'));

    await expect(pending).resolves.toMatchObject({ ok: false, errors: [{ code: 'host-error' }] });
  });

  it.each(['rendererId', 'buildId'] as const)(
    'rejects accessor-backed host %s without invoking it',
    async (field) => {
      let invoked = 0;
      const { session } = successfulFactory();
      Object.defineProperty(session, field, {
        enumerable: true,
        get() {
          invoked++;
          return 'mutable';
        },
      });
      const rasterizer = createSceneRasterizer({ hostFactory: { create: async () => session } });

      await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
        ok: false, errors: [{ code: 'host-error' }],
      });
      expect(invoked).toBe(0);
    },
  );

  it('snapshots primitive host identity immediately after creation', async () => {
    const { session } = successfulFactory();
    const mutable = { ...session };
    mutable.registerResources = async () => {
      Object.assign(mutable, { rendererId: 'changed-renderer', buildId: 'changed-build' });
      return [];
    };
    const rasterizer = createSceneRasterizer({
      hostFactory: { create: async () => mutable },
      hash: async () => HASH,
    });

    await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
      ok: true,
      artifact: { rendererId: 'render-core', buildId: 'build-1' },
    });
  });

  it('snapshots encoded output before hashing and rejects accessor-backed output', async () => {
    const { session } = successfulFactory();
    const encoded = {
      pngBytes: Uint8Array.from(PNG),
      width: 40,
      height: 20,
      diagnostics: [{ code: 'lossy-rendering' as const, feature: 'initial' }],
    };
    const rasterizer = createSceneRasterizer({
      hostFactory: { create: async () => ({ ...session, encodePng: async () => encoded }) },
      hash: async (bytes) => {
        encoded.pngBytes[0] = 0;
        encoded.width = 1;
        encoded.height = 1;
        encoded.diagnostics[0] = { code: 'lossy-rendering', feature: 'changed' };
        expect(bytes[0]).toBe(137);
        return HASH;
      },
    });

    await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
      ok: true,
      artifact: { width: 40, height: 20, pngBytes: PNG },
      diagnostics: [{ code: 'lossy-rendering', feature: 'initial' }],
    });

    let invoked = 0;
    const accessorOutput = { pngBytes: PNG, height: 20, diagnostics: [] } as Record<string, unknown>;
    Object.defineProperty(accessorOutput, 'width', {
      enumerable: true,
      get() {
        invoked++;
        return 40;
      },
    });
    const accessorRasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({ ...session, encodePng: async () => accessorOutput as never }),
      },
    });

    await expect(accessorRasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false, errors: [{ code: 'host-error' }],
    });
    expect(invoked).toBe(0);
  });

  it('keeps hash input isolated and rejects a digest computed after input mutation', async () => {
    const { factory } = successfulFactory();
    const rasterizer = createSceneRasterizer({
      hostFactory: factory,
      hash: async (bytes) => {
        bytes[0] = 0;
        return HASH;
      },
    });

    await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'host-error' }],
    });
  });

  it.each([
    ['register diagnostics', (session: SceneRasterizerHostSession) => ({
      ...session,
      registerResources: async () => [{ code: 'lossy-rendering', feature: 42 }],
    })],
    ['export envelope', (session: SceneRasterizerHostSession) => ({
      ...session,
      exportRoot: async () => ({ value: 'root', diagnostics: [], extra: true }),
    })],
    ['export diagnostics', (session: SceneRasterizerHostSession) => ({
      ...session,
      exportRoot: async () => ({
        value: 'root',
        diagnostics: [{ code: 'missing-resource', resourceKind: 'texture', id: 'x' }],
      }),
    })],
    ['encode envelope', (session: SceneRasterizerHostSession) => ({
      ...session,
      encodePng: async () => ({
        pngBytes: PNG, width: 1, height: 1, diagnostics: [], extra: true,
      }),
    })],
  ] as const)('rejects malformed host %s', async (_label, mutate) => {
    const { session } = successfulFactory();
    const rasterizer = createSceneRasterizer({
      hostFactory: { create: async () => mutate(session) as SceneRasterizerHostSession },
      hash: async () => HASH,
    });

    await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'host-error' }],
    });
  });

  it('rejects accessor-backed export envelopes without invoking getters', async () => {
    const { session } = successfulFactory();
    let invoked = 0;
    const exported = { diagnostics: [] } as Record<string, unknown>;
    Object.defineProperty(exported, 'value', {
      enumerable: true,
      get() {
        invoked++;
        return 'root';
      },
    });
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({ ...session, exportRoot: async () => exported as never }),
      },
    });

    await expect(rasterizer.rasterize(request())).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'host-error' }],
    });
    expect(invoked).toBe(0);
  });

  it('does not invoke a queued synchronous decode after immediate cancellation', async () => {
    const controller = new AbortController();
    const decode = vi.fn(() => decodeNativeSceneSnapshot(snapshot()));
    const { factory } = successfulFactory();
    const rasterizer = createSceneRasterizer({ hostFactory: factory, decodeSnapshot: decode });

    const rendering = rasterizer.rasterize(request({ signal: controller.signal }));
    controller.abort();

    await expect(rendering).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'cancelled' }],
    });
    expect(decode).not.toHaveBeenCalled();
  });

  it('uses AbortSignal intrinsics instead of hostile own properties', async () => {
    const controller = new AbortController();
    let hostileCalls = 0;
    Object.defineProperties(controller.signal, {
      aborted: {
        configurable: true,
        get() {
          hostileCalls++;
          throw new Error('hostile aborted getter');
        },
      },
      addEventListener: {
        configurable: true,
        value: () => {
          hostileCalls++;
          throw new Error('hostile addEventListener');
        },
      },
      removeEventListener: {
        configurable: true,
        value: () => {
          hostileCalls++;
          throw new Error('hostile removeEventListener');
        },
      },
    });
    const { factory } = successfulFactory();
    const rasterizer = createSceneRasterizer({ hostFactory: factory, hash: async () => HASH });

    await expect(rasterizer.rasterize(request({ signal: controller.signal }))).resolves.toMatchObject({
      ok: true,
    });
    expect(hostileCalls).toBe(0);
  });

  it.each([
    ['throwing signal-like object', {
      get aborted() { throw new Error('hostile getter'); },
      addEventListener() { throw new Error('hostile add'); },
      removeEventListener() { throw new Error('hostile remove'); },
    }],
    ['proxied native signal', new Proxy(new AbortController().signal, {})],
  ] as const)('returns invalid-request for a %s without rejecting', async (_label, signal) => {
    const create = vi.fn();
    const rasterizer = createSceneRasterizer({ hostFactory: { create } });

    await expect(rasterizer.rasterize(request({ signal: signal as AbortSignal }))).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'invalid-request' }],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('freezes each diagnostic object in the final result', async () => {
    const { session } = successfulFactory();
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          registerResources: async () => [{ code: 'lossy-rendering', feature: 'fallback' }],
        }),
      },
      hash: async () => HASH,
    });

    const result = await rasterizer.rasterize(request());

    expect(result).toMatchObject({
      ok: true,
      diagnostics: [{ code: 'lossy-rendering', feature: 'fallback' }],
    });
    expect(Object.isFrozen(result.diagnostics[0])).toBe(true);
    expect(() => Object.assign(result.diagnostics[0]!, { feature: 'mutated' })).toThrow(TypeError);
    expect(result.diagnostics[0]).toEqual({ code: 'lossy-rendering', feature: 'fallback' });
  });

  it('counts synchronous preflight and host work against a monotonic deadline', async () => {
    let now = 0;
    const create = vi.fn();
    const preflightTimeout = createSceneRasterizer({
      hostFactory: { create },
      now: () => {
        const current = now;
        now = 6;
        return current;
      },
    });

    await expect(preflightTimeout.rasterize(request({ timeoutMs: 5 }))).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'timeout', timeoutMs: 5 }],
    });
    expect(create).not.toHaveBeenCalled();

    now = 0;
    const { session } = successfulFactory();
    const hostTimeout = createSceneRasterizer({
      hostFactory: {
        create: async () => ({
          ...session,
          registerResources: () => {
            now = CANDIDATE_RENDER_LIMITS.minWallTimeMs + 1;
            return [];
          },
        }),
      },
      now: () => now,
    });

    await expect(hostTimeout.rasterize(request({
      timeoutMs: CANDIDATE_RENDER_LIMITS.minWallTimeMs,
    }))).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'timeout', timeoutMs: CANDIDATE_RENDER_LIMITS.minWallTimeMs }],
    });
  });

  it('times out an in-flight host and does not publish its late result', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const never = new Promise<SceneRasterizerRootExport>(() => {});
    const { session } = successfulFactory(events);
    const rasterizer = createSceneRasterizer({
      hostFactory: {
        create: async () => ({ ...session, exportRoot: async () => never }),
      },
    });

    const pending = rasterizer.rasterize(request({ timeoutMs: 5 }));
    await vi.advanceTimersByTimeAsync(5);
    const result = await pending;

    expect(result).toMatchObject({ ok: false, errors: [{ code: 'timeout', timeoutMs: 5 }] });
    expect(events).toContain('dispose-host');
    expect(events.some((event) => event.startsWith('encode:'))).toBe(false);
  });
});
