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
import type {
  SceneRasterizerRequest,
  SceneRasterizerRootExport,
} from '../../src/render-core/SceneRasterizer';

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const HASH = `sha256:${'a'.repeat(64)}`;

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
      expect(options.background).toEqual({ kind: 'solid', rgba: 0x11223344 });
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
      const rasterizer = createSceneRasterizer({
        decodeSnapshot: stage === 'decode' ? async () => decode : async () => graph,
        hostFactory: {
          create: stage === 'create' ? factoryCreate : async () => session,
        },
      });

      const pending = rasterizer.rasterize(request({ signal: controller.signal }));
      if (stage === 'create') await vi.waitFor(() => expect(factoryCreate).toHaveBeenCalledOnce());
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
