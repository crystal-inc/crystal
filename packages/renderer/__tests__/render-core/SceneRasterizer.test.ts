import {
  canonicalJsonByteLength,
  createCanonicalByteArray,
  installDevTrace,
} from '@repo/shared';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneResourceEntry,
  hashNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
  NativeSceneResourceDecodeLimitError,
  NATIVE_SCENE_RESOURCE_LIMITS,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createFrozenSceneResourceSource,
  createRasterByteSource,
  preflightSceneRasterizerRequest,
} from '../../src';
import { CANDIDATE_RENDER_LIMITS } from '../../src/render-core/candidateRenderLimits';
import { sparseByteArray } from './_sparseByteArray';

const TEN_THOUSAND_NODE_SNAPSHOT: NativeSceneSnapshotV4 = {
  schemaVersion: 4,
  nodes: Array.from({ length: 10_000 }, (_unused, index) => {
    const id =
      index === 0 ? 'root' : `node-${index.toString().padStart(5, '0')}`;
    return {
      id,
      type: index === 0 ? 'frame' : 'rect',
      name: id,
      parentId: index === 0 ? null : 'root',
      components: {
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      },
    };
  }),
  rootIds: ['root'],
};

const TEN_THOUSAND_NODE_SNAPSHOT_HASH = hashNativeSceneSnapshot(
  TEN_THOUSAND_NODE_SNAPSHOT,
);

function validRequest() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame');
  root.id = 'root';
  root.name = 'root';
  graph.addNode(root);
  const child = createNode('rect');
  child.id = 'child';
  child.name = 'child';
  graph.addNode(child, 'root');
  const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
  return requestForSnapshot(snapshot);
}

function requestForSnapshot(snapshot: NativeSceneSnapshotV4) {
  const resources = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  return {
    materialization: {
      snapshot,
      resources,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    viewport: {
      scale: 2,
      width: 100,
      height: 50,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 1_024,
    },
  };
}

describe('preflightSceneRasterizerRequest', () => {
  it('preserves both the wire dependency order and the session font registration order', async () => {
    const request = validRequest();
    const face = {
      family: 'Fallback',
      style: 'normal',
      isFallback: true,
    } as const;
    const fonts = [
      { ...face, id: 'a-bold', weight: 700, bytes: Uint8Array.of(7) },
      { ...face, id: 'z-regular', weight: 400, bytes: Uint8Array.of(4) },
    ];
    const resources = createNativeSceneResourceBundle({
      ...request.materialization.resources,
      fonts: fonts.map((font) => ({ ...font, bytes: [...font.bytes] })),
    });
    const wire = preflightSceneRasterizerRequest({
      ...request,
      materialization: { ...request.materialization, resources },
    });
    const binary = preflightSceneRasterizerRequest(
      request,
      await createRasterByteSource(fonts, []),
    );
    if (!wire.ok || !binary.ok)
      throw new Error('font order fixture was rejected');
    expect(binary.value.requiredResources).toEqual(
      wire.value.requiredResources,
    );
    expect(binary.value.requiredResources.map((face) => face.id)).toEqual([
      'a-bold',
      'z-regular',
    ]);
    const source = binary.value.binarySource!;
    expect(source.listFonts()).toEqual(
      createFrozenSceneResourceSource(wire.value.selectedResources).listFonts(),
    );
    expect(source.listFonts().map((face) => face.id)).toEqual([
      'z-regular',
      'a-bold',
    ]);
  });

  it('charges the complete canonical input bundle at its exact UTF-8 byte boundary', async () => {
    const request = validRequest();
    const logical = createNativeSceneResourceBundle({
      ...request.materialization.resources,
      tokenSets: [{ id: 'unused-set', name: 'Zażółć', tokens: {} }],
      tokenSetOrder: ['unused-set'],
      tokenSetStatuses: { 'unused-set': 'enabled' },
    });
    const font = {
      id: 'f-é',
      family: 'A"',
      weight: 400,
      style: 'normal',
      isFallback: false,
    } as const;
    const image = { mimeType: 'image/png', width: 1, height: 1 } as const;
    const wire = createNativeSceneResourceBundle({
      ...logical,
      fonts: [{ ...font, bytes: [9, 10, 99, 100, 255] }],
      images: [
        { ...image, id: 'a', bytes: [1] },
        { ...image, id: 'b', bytes: [22] },
      ],
    });
    const fonts = [{ ...font, bytes: Uint8Array.of(9, 10, 99, 100, 255) }];
    const images = wire.images.map(({ contentHash: _hash, ...entry }) => ({
      ...entry,
      bytes: Uint8Array.from(entry.bytes),
    }));
    const source = await createRasterByteSource(fonts, images);
    const candidate = (resources: typeof wire) => ({
      ...request,
      materialization: { ...request.materialization, resources },
    });
    const maximum = NATIVE_SCENE_RESOURCE_LIMITS.maxCanonicalJsonBytes;
    const exact = canonicalJsonByteLength(wire);
    try {
      Reflect.set(NATIVE_SCENE_RESOURCE_LIMITS, 'maxCanonicalJsonBytes', exact);
      expect(
        preflightSceneRasterizerRequest(candidate(structuredClone(wire))).ok,
      ).toBe(true);
      expect(
        preflightSceneRasterizerRequest(candidate(logical), source).ok,
      ).toBe(true);
      Reflect.set(
        NATIVE_SCENE_RESOURCE_LIMITS,
        'maxCanonicalJsonBytes',
        exact - 1,
      );
      const binary = preflightSceneRasterizerRequest(
        candidate(logical),
        source,
      );
      expect(binary).toEqual(
        preflightSceneRasterizerRequest(candidate(structuredClone(wire))),
      );
      expect(binary).toMatchObject({
        ok: false,
        error: {
          kind: 'invalid-input',
          message: expect.stringContaining('canonical JSON byte bound'),
        },
      });
      await expect(
        createRasterByteSource(fonts, images, undefined, logical),
      ).rejects.toThrow('canonical JSON byte bound');
    } finally {
      Reflect.set(
        NATIVE_SCENE_RESOURCE_LIMITS,
        'maxCanonicalJsonBytes',
        maximum,
      );
    }
  });

  it('admits only selected binary resources, including the fallback used during layout', async () => {
    const face = {
      id: 'a',
      family: 'Fallback',
      weight: 400,
      style: 'normal',
      isFallback: true,
      bytes: Uint8Array.of(5, 6),
    } as const;
    const unused = {
      id: 'unused',
      mimeType: 'image/png',
      width: 1,
      height: 1,
      bytes: Uint8Array.of(0),
    } as const;
    const source = await createRasterByteSource([face], [unused]);
    const request = validRequest();
    const result = preflightSceneRasterizerRequest(request, source);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.value.binarySource?.listFonts()).toEqual(source.listFonts());
    expect(result.value.binarySource?.listImages()).toEqual([]);
    expect(result.value.requiredResources).toMatchObject([
      { kind: 'font', id: 'a', byteLength: 2 },
    ]);
    expect(result.value.selectedResources.fonts).toEqual([]);
    const resources = createNativeSceneResourceBundle({
      ...request.materialization.resources,
      fonts: [{ ...face, bytes: [5, 6] }],
    });
    expect(
      preflightSceneRasterizerRequest(
        {
          ...request,
          materialization: { ...request.materialization, resources },
        },
        source,
      ).ok,
    ).toBe(false);
  });

  it('admits the program definitions a scene uses and carries them to the session', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    root.components.fills = {
      fills: [
        {
          paint: { type: 'program', programId: 'wave', inputs: {} },
          opacity: 1,
          visible: true,
        },
      ],
    };
    graph.addNode(root);
    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
    const result = preflightSceneRasterizerRequest({
      ...validRequest(),
      materialization: {
        snapshot,
        snapshotHash: hashNativeSceneSnapshot(snapshot),
        resources: createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: [],
          images: [],
          tokenSets: [],
          themes: [],
          themeGroups: [],
          activeThemes: [],
          programs: [
            {
              id: 'wave',
              name: 'Wave',
              role: 'fill',
              source: 'half4 main(float2 p) { return half4(1); }',
              inputs: [],
            },
          ],
        }),
      },
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(
      result.value.selectedResources.programs?.map(({ id }) => id),
    ).toEqual(['wave']);
  });

  it('owns default roots and validates explicit selection with ordered roots', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame');
    root.id = 'root';
    root.name = 'root';
    graph.addNode(root);
    const child = createNode('rect');
    child.id = 'child';
    child.name = 'child';
    graph.addNode(child, root.id);

    const request = requestForSnapshot(
      encodeNativeSceneSnapshot(graph, ['root']),
    );
    const prepared = preflightSceneRasterizerRequest(request);
    if (!prepared.ok) throw new Error(JSON.stringify(prepared));
    expect(prepared.value.selection.rootIds).toEqual(['root']);
    expect(prepared.value.nodeIds).toEqual(['child', 'root']);
    expect(prepared.value.timeoutMs).toBe(10_000);
    expect(prepared.value.snapshotHash).toBe(
      hashNativeSceneSnapshot(request.materialization.snapshot),
    );
    expect(Object.isFrozen(prepared.value)).toBe(true);
    expect(prepared.value.snapshot).not.toBe(request.materialization.snapshot);
    expect(prepared.value.resources).toBe(request.materialization.resources);

    for (const id of ['root-a', 'root-b']) {
      const root = createNode('frame');
      root.id = id;
      root.name = id;
      graph.addNode(root);
    }
    const base = requestForSnapshot(
      encodeNativeSceneSnapshot(graph, ['root-a', 'root-b']),
    );
    expect(base.materialization.snapshot.rootIds).toEqual(['root-a', 'root-b']);

    const ordered = preflightSceneRasterizerRequest({
      ...base,
      selection: { rootIds: ['root-b', 'root-a'] },
    });
    expect(ordered.ok).toBe(true);
    if (ordered.ok)
      expect(ordered.value.selection.rootIds).toEqual(['root-b', 'root-a']);

    for (const rootIds of [[], ['root-a', 'root-a'], ['foreign'], ['']]) {
      const result = preflightSceneRasterizerRequest({
        ...base,
        selection: { rootIds },
      });
      expect(result.ok, JSON.stringify(rootIds)).toBe(false);
    }

    const oversized = preflightSceneRasterizerRequest({
      ...base,
      selection: { rootIds: Array(33).fill('root-a') },
    });
    expect(oversized).toMatchObject({
      ok: false,
      error: { kind: 'resource-limit', limit: 'root-count', actual: 33 },
    });
    graph.destroy();
  });

  it('verifies the semantic snapshot hash before selection traversal and distinguishes it from PNG hashing', () => {
    const request = validRequest();
    request.materialization.snapshotHash = `sha256:${'0'.repeat(64)}`;

    const result = preflightSceneRasterizerRequest({
      ...request,
      selection: { rootIds: ['foreign'] },
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'snapshot-hash-mismatch',
        expected: `sha256:${'0'.repeat(64)}`,
        actual: hashNativeSceneSnapshot(request.materialization.snapshot),
      },
    });
    const source = readFileSync('src/render-core/SceneRasterizer.ts', 'utf8');
    expect(source).not.toMatch(/decodeNativeSceneSnapshot/);
    expect(source).toMatch(/hashNativeSceneSnapshot/);
  });

  it('accepts gradient-stop-id equivalence under the shared semantic snapshot hash', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      fills: {
        fills: [
          {
            paint: {
              type: 'linear-gradient',
              stops: [
                {
                  id: 'stop-a',
                  position: 0,
                  color: { r: 1, g: 0, b: 0, a: 1 },
                },
                {
                  id: 'stop-b',
                  position: 1,
                  color: { r: 0, g: 0, b: 1, a: 1 },
                },
              ],
              angle: 45,
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    root.id = 'gradient';
    root.name = 'gradient';
    graph.addNode(root);
    const original = encodeNativeSceneSnapshot(graph, ['gradient']);
    const equivalent = JSON.parse(JSON.stringify(original));
    equivalent.nodes[0].components.fills.fills[0].paint.stops[0].id = 'other-a';
    equivalent.nodes[0].components.fills.fills[0].paint.stops[1].id = 'other-b';
    const request = validRequest();
    request.materialization.snapshot = equivalent;
    request.materialization.snapshotHash = hashNativeSceneSnapshot(original);

    const result = preflightSceneRasterizerRequest(request);

    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.snapshotHash).toBe(hashNativeSceneSnapshot(original));
  });

  it('rejects missing or malformed hashes with a stable field', () => {
    const malformed = validRequest() as unknown as {
      materialization: Record<string, unknown>;
      viewport: unknown;
    };
    malformed.materialization.snapshotHash = 'ABC';
    expect(preflightSceneRasterizerRequest(malformed)).toMatchObject({
      ok: false,
      error: {
        kind: 'invalid-input',
        field: 'request.materialization.snapshotHash',
      },
    });
    delete malformed.materialization.snapshotHash;
    expect(preflightSceneRasterizerRequest(malformed)).toMatchObject({
      ok: false,
      error: {
        kind: 'invalid-input',
        field: 'request.materialization.snapshotHash',
      },
    });
  });

  it('rejects a malformed hash before walking bounded snapshot entries', () => {
    const request = validRequest();
    const bulkOwnKeys = vi.fn(() => {
      throw new Error('bulk snapshot walk must not run');
    });
    const nodes = new Proxy(request.materialization.snapshot.nodes, {
      ownKeys: bulkOwnKeys,
    });

    const result = preflightSceneRasterizerRequest({
      ...request,
      materialization: {
        ...request.materialization,
        snapshot: { ...request.materialization.snapshot, nodes },
        snapshotHash: 'not-a-digest',
      },
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'invalid-input',
        field: 'request.materialization.snapshotHash',
      },
    });
    expect(bulkOwnKeys).not.toHaveBeenCalled();
  });

  it('rejects accessors, symbols, exotic prototypes, reflection traps, sparse arrays, and array extras without coercion', () => {
    const materializationGetter = vi.fn(() => {
      throw new Error('getter must not run');
    });
    const accessorRequest: Record<string, unknown> = {
      viewport: validRequest().viewport,
    };
    Object.defineProperty(accessorRequest, 'materialization', {
      enumerable: true,
      get: materializationGetter,
    });
    expect(preflightSceneRasterizerRequest(accessorRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input', field: 'request.materialization' },
    });
    expect(materializationGetter).not.toHaveBeenCalled();

    const withSymbol = validRequest();
    Object.defineProperty(withSymbol, Symbol('extra'), {
      enumerable: true,
      value: true,
    });
    expect(preflightSceneRasterizerRequest(withSymbol).ok).toBe(false);

    const exotic = Object.assign(
      Object.create({ inherited: true }),
      validRequest(),
    );
    expect(preflightSceneRasterizerRequest(exotic).ok).toBe(false);

    const traps = {
      ownKeys: vi.fn(() => {
        throw new Error('proxy trap must not escape');
      }),
    } satisfies ProxyHandler<ReturnType<typeof validRequest>>;
    const proxy = new Proxy(validRequest(), traps);
    expect(preflightSceneRasterizerRequest(proxy)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input' },
    });

    const sparse = validRequest();
    const sparseRoots = new Array<string>(1);
    expect(
      preflightSceneRasterizerRequest({
        ...sparse,
        selection: { rootIds: sparseRoots },
      }),
    ).toMatchObject({ ok: false, error: { kind: 'invalid-input' } });

    const extraRoots = ['root'];
    Object.defineProperty(extraRoots, 'extra', { enumerable: true, value: 1 });
    expect(
      preflightSceneRasterizerRequest({
        ...validRequest(),
        selection: { rootIds: extraRoots },
      }),
    ).toMatchObject({ ok: false, error: { kind: 'invalid-input' } });
  });

  it('works without Node proxy detection and snapshots a stable transparent proxy without aliasing', () => {
    const runtimeProcess = globalThis.process;
    vi.stubGlobal('process', undefined);
    try {
      const request = validRequest();
      request.materialization.snapshot = JSON.parse(
        JSON.stringify(request.materialization.snapshot),
      );
      const result = preflightSceneRasterizerRequest(new Proxy(request, {}));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      request.viewport.scale = 4;
      (request.materialization.snapshot.nodes[0]! as { name: string }).name =
        'mutated';
      expect(result.value.viewport.scale).toBe(2);
      expect(result.value.snapshot.nodes[0]?.name).toBe('root');
      expect(result.value.snapshot).not.toBe(request.materialization.snapshot);
    } finally {
      vi.stubGlobal('process', runtimeProcess);
    }
  });

  it('never accepts a shape-shifting resource proxy that changes after validation', () => {
    const request = validRequest();
    const validResources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'font',
          family: 'Shape Shift',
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
    const shiftedFonts = [
      {
        ...validResources.fonts[0]!,
        contentHash: `sha256:${'0'.repeat(64)}`,
      },
    ];
    let fontReads = 0;
    const mutableResources = JSON.parse(JSON.stringify(validResources));
    const resources = new Proxy(mutableResources, {
      get: (target, key, receiver) => {
        if (key === 'fonts' && ++fontReads >= 4) return shiftedFonts;
        return Reflect.get(target, key, receiver);
      },
    });

    const result = preflightSceneRasterizerRequest({
      ...request,
      materialization: { ...request.materialization, resources },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.resources.fonts[0]?.contentHash).toBe(
      validResources.fonts[0]?.contentHash,
    );
  });

  it('does not trust forged decoder-limit errors thrown by hostile resource reflection', () => {
    const validResources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [{ id: 'set', name: 'Set', tokens: {} }],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const plausible = new NativeSceneResourceDecodeLimitError(
      'binary-resource-count',
      513,
      512,
    );
    const malformed = new NativeSceneResourceDecodeLimitError(
      'binary-resource-bytes',
      1,
      0,
    );
    Object.assign(malformed as unknown as Record<string, unknown>, {
      actual: 'forged',
      maximum: Number.NaN,
    });

    for (const forged of [plausible, malformed]) {
      const tokens = new Proxy(
        {},
        {
          ownKeys: () => {
            throw forged;
          },
        },
      );
      const request = validRequest();
      request.materialization.resources = {
        ...validResources,
        tokenSets: [{ ...validResources.tokenSets[0]!, tokens }],
      };

      expect(preflightSceneRasterizerRequest(request)).toMatchObject({
        ok: false,
        error: { kind: 'invalid-input', field: 'request' },
      });
    }
  });

  it('maps clone-phase candidate resource limits before allocating the crossing array', () => {
    const request = validRequest();
    const validResources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'font',
          family: 'Guarded',
          weight: 400,
          style: 'normal',
          bytes: [1],
        },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const mutableResources = JSON.parse(JSON.stringify(validResources));
    const shifted = {
      fonts: mutableResources.fonts,
      images: new Array(512).fill(null),
    };
    const descriptorReads = new Map<PropertyKey, number>();
    const resources = new Proxy(mutableResources, {
      getOwnPropertyDescriptor: (target, key) => {
        const reads = (descriptorReads.get(key) ?? 0) + 1;
        descriptorReads.set(key, reads);
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (
          descriptor &&
          'value' in descriptor &&
          reads >= 4 &&
          (key === 'fonts' || key === 'images')
        ) {
          return { ...descriptor, value: shifted[key] };
        }
        return descriptor;
      },
    });
    const NativeArray = globalThis.Array;
    const crossingAllocations = vi.fn();
    const InstrumentedArray = new Proxy(NativeArray, {
      construct: (target, argumentsList, newTarget) => {
        if (argumentsList.length === 1 && argumentsList[0] === 512) {
          crossingAllocations();
        }
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    vi.stubGlobal('Array', InstrumentedArray);
    try {
      const result = preflightSceneRasterizerRequest({
        ...request,
        materialization: { ...request.materialization, resources },
      });

      expect(result).toMatchObject({
        ok: false,
        error: {
          kind: 'resource-limit',
          limit: 'resource-count',
          actual: 513,
          maximum: 512,
        },
      });
      expect(crossingAllocations).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('Array', NativeArray);
    }
  });

  it('rechecks parsed snapshot root counts and derives omitted selection from parsed roots', () => {
    const graph = createStandaloneSceneGraph();
    const rootIds = Array.from({ length: 33 }, (_, index) => `root-${index}`);
    for (const id of rootIds) {
      const root = createNode('frame');
      root.id = id;
      root.name = id;
      graph.addNode(root);
    }
    const fullSnapshot = encodeNativeSceneSnapshot(graph, rootIds);
    const mutableSnapshot = JSON.parse(JSON.stringify(fullSnapshot));
    const descriptorReads = new Map<PropertyKey, number>();
    const snapshot = new Proxy(mutableSnapshot, {
      getOwnPropertyDescriptor: (target, key) => {
        const reads = (descriptorReads.get(key) ?? 0) + 1;
        descriptorReads.set(key, reads);
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (
          descriptor &&
          'value' in descriptor &&
          key === 'rootIds' &&
          reads < 4
        ) {
          return { ...descriptor, value: ['root-0'] };
        }
        return descriptor;
      },
    });
    const request = validRequest();

    const result = preflightSceneRasterizerRequest({
      ...request,
      materialization: {
        ...request.materialization,
        snapshot,
        snapshotHash: hashNativeSceneSnapshot(fullSnapshot),
      },
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'resource-limit',
        limit: 'root-count',
        actual: 33,
        maximum: 32,
      },
    });
  });

  it('rechecks owned codec resource counts and bytes independently of decoder guards', async () => {
    const request = validRequest();
    const emptyResources = request.materialization.resources;
    let decodedResources: unknown = emptyResources;
    vi.resetModules();
    vi.doMock('@repo/engine/serialization', async (importOriginal) => {
      const actual =
        await importOriginal<typeof import('@repo/engine/serialization')>();
      return {
        ...actual,
        decodeNativeSceneResourceBundle: () => decodedResources,
      };
    });
    try {
      const { preflightSceneRasterizerRequest: isolatedPreflight } =
        await import('../../src/render-core/SceneRasterizer');
      decodedResources = {
        ...emptyResources,
        fonts: new Array(513).fill(null),
      };
      expect(isolatedPreflight(request)).toMatchObject({
        ok: false,
        error: {
          kind: 'resource-limit',
          limit: 'resource-count',
          actual: 513,
          maximum: 512,
        },
      });

      decodedResources = {
        ...emptyResources,
        fonts: [{ bytes: sparseByteArray(64 * 1024 * 1024 + 1) }],
      };
      expect(isolatedPreflight(request)).toMatchObject({
        ok: false,
        error: {
          kind: 'resource-limit',
          limit: 'input-resource-bytes',
          actual: 64 * 1024 * 1024 + 1,
          maximum: 64 * 1024 * 1024,
        },
      });
    } finally {
      vi.doUnmock('@repo/engine/serialization');
      vi.resetModules();
    }
  });

  it('returns cancellation after O(1) envelope checks without walking hostile nested scene data', () => {
    const request = validRequest();
    const snapshot = JSON.parse(
      JSON.stringify(request.materialization.snapshot),
    );
    const nameGetter = vi.fn(() => {
      throw new Error('nested getter must not run');
    });
    Object.defineProperty(snapshot.nodes[0], 'name', {
      enumerable: true,
      get: nameGetter,
    });
    const controller = new AbortController();
    controller.abort();

    const result = preflightSceneRasterizerRequest({
      ...request,
      materialization: { ...request.materialization, snapshot },
      signal: controller.signal,
    });

    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'cancelled' },
    });
    expect(nameGetter).not.toHaveBeenCalled();
  });

  it('retains the genuine signal identity while owning every accepted DTO and byte array', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('text');
    root.id = 'root';
    root.name = 'root';
    root.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'selected', marks: [] }] },
    ]);
    graph.addNode(root);
    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'font',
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
    const mutableSnapshot = JSON.parse(JSON.stringify(snapshot));
    const mutableResources = JSON.parse(JSON.stringify(resources));
    const selection = { rootIds: ['root'] };
    const controller = new AbortController();
    const request = {
      ...validRequest(),
      materialization: {
        snapshot: mutableSnapshot,
        resources: mutableResources,
        snapshotHash: hashNativeSceneSnapshot(snapshot),
      },
      selection,
      signal: controller.signal,
    };

    const result = preflightSceneRasterizerRequest(request);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    mutableSnapshot.nodes[0].name = 'mutated';
    mutableResources.fonts[0].bytes[0] = 255;
    selection.rootIds[0] = 'mutated';
    expect(result.value.snapshot.nodes[0]?.name).toBe('root');
    expect(result.value.resources.fonts[0]?.bytes).toEqual([1, 2, 3]);
    expect(result.value.selection.rootIds).toEqual(['root']);
    expect(result.value.signal).toBe(controller.signal);
    expect(Object.isFrozen(controller.signal)).toBe(false);
    expect(Object.isFrozen(result.value.selection.rootIds)).toBe(true);
    expect(Object.isFrozen(result.value.viewport.background)).toBe(true);
  });

  it('copies each selected raw resource byte array exactly once', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('text');
    root.id = 'root';
    root.name = 'root';
    root.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'selected', marks: [] }] },
    ]);
    graph.addNode(root);
    const imageId = 'a'.repeat(40);
    const image = createNode('image', {
      image: { src: imageId, fit: 'contain' },
    });
    image.id = 'image';
    image.name = 'image';
    graph.addNode(image, 'root');
    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
    const request = validRequest();
    request.materialization.snapshot = snapshot;
    request.materialization.snapshotHash = hashNativeSceneSnapshot(snapshot);
    const fontByteLength = 257;
    const imageByteLength = 263;
    request.materialization.resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'font',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          bytes: new Array(fontByteLength).fill(7),
        },
      ],
      images: [
        {
          id: imageId,
          mimeType: 'image/png',
          width: 1,
          height: 1,
          bytes: new Array(imageByteLength).fill(11),
        },
      ],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    // Model a wire-decoded caller; certified in-process owners are reused.
    request.materialization.resources = structuredClone(
      request.materialization.resources,
    );
    const NativeArray = globalThis.Array;
    const NativeUint8Array = globalThis.Uint8Array;
    const matchingArrayAllocations = vi.fn();
    const matchingTypedArrayAllocations = vi.fn();
    const byteLengths = new Set([fontByteLength, imageByteLength]);
    const InstrumentedArray = new Proxy(NativeArray, {
      construct: (target, argumentsList, newTarget) => {
        if (
          argumentsList.length === 1 &&
          typeof argumentsList[0] === 'number' &&
          byteLengths.has(argumentsList[0])
        ) {
          matchingArrayAllocations(argumentsList[0]);
        }
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    const InstrumentedUint8Array = new Proxy(NativeUint8Array, {
      construct: (target, argumentsList, newTarget) => {
        const input = argumentsList[0];
        const inputLength =
          typeof input === 'number'
            ? input
            : Array.isArray(input)
              ? input.length
              : ArrayBuffer.isView(input)
                ? input.byteLength
                : undefined;
        if (inputLength !== undefined && byteLengths.has(inputLength))
          matchingTypedArrayAllocations(inputLength);
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    vi.stubGlobal('Array', InstrumentedArray);
    vi.stubGlobal('Uint8Array', InstrumentedUint8Array);
    try {
      const result = preflightSceneRasterizerRequest(request);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(matchingArrayAllocations.mock.calls).toEqual([[257], [263]]);
      expect(matchingTypedArrayAllocations).not.toHaveBeenCalled();
      expect(result.value.resources.fonts[0]!.bytes).not.toBe(
        request.materialization.resources.fonts[0]!.bytes,
      );
      expect(result.value.resources.images[0]!.bytes).not.toBe(
        request.materialization.resources.images[0]!.bytes,
      );
      expect(result.value.selectedResources.fonts[0]!.bytes).toBe(
        result.value.resources.fonts[0]!.bytes,
      );
      expect(result.value.selectedResources.images[0]!.bytes).toBe(
        result.value.resources.images[0]!.bytes,
      );
    } finally {
      vi.stubGlobal('Array', NativeArray);
      vi.stubGlobal('Uint8Array', NativeUint8Array);
    }
  });

  it('enforces viewport, wall-time, resource-count, and raw byte limits before codec work', () => {
    const cases: Array<
      readonly [string, (request: ReturnType<typeof validRequest>) => void]
    > = [
      ['scale', (request) => (request.viewport.scale = 9)],
      ['dimension', (request) => (request.viewport.width = 8_192)],
      [
        'pixel-count',
        (request) => {
          request.viewport.scale = 1;
          request.viewport.width = 8_001;
          request.viewport.height = 8_000;
        },
      ],
      ['output-bytes', (request) => (request.viewport.maxOutputBytes = 0)],
      ['wall-time', (request) => Object.assign(request, { timeoutMs: 30_001 })],
    ];
    for (const [limit, mutate] of cases) {
      const request = validRequest();
      mutate(request);
      expect(preflightSceneRasterizerRequest(request), limit).toMatchObject({
        ok: false,
        error: { kind: 'resource-limit', limit },
      });
    }

    const tooManyResources = validRequest();
    tooManyResources.materialization.resources = {
      ...tooManyResources.materialization.resources,
      images: Array(513).fill(null),
    } as never;
    expect(preflightSceneRasterizerRequest(tooManyResources)).toMatchObject({
      ok: false,
      error: { kind: 'resource-limit', limit: 'resource-count', actual: 513 },
    });

    const hugeBytes = validRequest();
    hugeBytes.materialization.resources = {
      schemaVersion: 2,
      fonts: [0, 1, 2, 3].map((index) => ({
        id: `font-${index}`,
        family: `Family ${index}`,
        weight: 400,
        style: 'normal',
        bytes: sparseByteArray(20 * 1024 * 1024),
        contentHash: `sha256:${'0'.repeat(64)}`,
      })),
      images: [],
      tokenSets: [],
      tokenSetOrder: [],
      tokenSetStatuses: {},
      themes: [],
      themeGroups: [],
      activeThemes: [],
    } as never;
    expect(preflightSceneRasterizerRequest(hugeBytes)).toMatchObject({
      ok: false,
      error: {
        kind: 'resource-limit',
        limit: 'input-resource-bytes',
        actual: 80 * 1024 * 1024,
        maximum: 64 * 1024 * 1024,
      },
    });
  });

  it('admits a viewport by the device pixels it draws, not its world size', () => {
    const tall = validRequest();
    tall.viewport.scale = 2000 / 9000;
    tall.viewport.width = 1_440;
    tall.viewport.height = 9_000;
    expect(preflightSceneRasterizerRequest(tall)).toMatchObject({ ok: true });

    const oversized = validRequest();
    oversized.viewport.scale = 1;
    oversized.viewport.width = 1_440;
    oversized.viewport.height = 9_000;
    expect(preflightSceneRasterizerRequest(oversized)).toMatchObject({
      ok: false,
      error: { kind: 'resource-limit', limit: 'dimension', actual: 9_000 },
    });
  });

  it('accepts the optional font subset tag and fallback flag the resource bundle defines', () => {
    const request = validRequest();
    request.materialization.resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'inter',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          bytes: [1],
          subsetTag: 'latin',
        },
        {
          id: 'fallback',
          family: 'Fallback',
          weight: 400,
          style: 'normal',
          bytes: [2],
          isFallback: true,
        },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    expect(preflightSceneRasterizerRequest(request)).toMatchObject({
      ok: true,
    });

    const badTag = JSON.parse(
      JSON.stringify(request.materialization.resources),
    );
    badTag.fonts[0].subsetTag = 7;
    const badTagRequest = validRequest();
    badTagRequest.materialization.resources = badTag;
    expect(preflightSceneRasterizerRequest(badTagRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input' },
    });
  });

  it('preserves codec rejection for content hashes, duplicate ids/tuples, MIME types, and styles', () => {
    const duplicateTuple = validRequest();
    duplicateTuple.materialization.resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        { id: 'a', family: 'Inter', weight: 400, style: 'normal', bytes: [1] },
        { id: 'b', family: 'Inter', weight: 400, style: 'normal', bytes: [2] },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    expect(preflightSceneRasterizerRequest(duplicateTuple)).toMatchObject({
      ok: false,
      error: {
        kind: 'invalid-input',
        field: 'request.materialization.resources.fonts[1]',
      },
    });

    const badHash = validRequest();
    const resource = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [
        {
          id: 'image',
          mimeType: 'image/png',
          width: 1,
          height: 1,
          bytes: [1],
        },
      ],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const mutableResource = JSON.parse(JSON.stringify(resource));
    mutableResource.images[0].bytes[0] = 2;
    badHash.materialization.resources = mutableResource;
    expect(preflightSceneRasterizerRequest(badHash)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input' },
    });

    const badMime = JSON.parse(JSON.stringify(resource));
    badMime.images[0].mimeType = 'image/gif';
    const mimeRequest = validRequest();
    mimeRequest.materialization.resources = badMime;
    expect(preflightSceneRasterizerRequest(mimeRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input' },
    });

    const badStyle = JSON.parse(
      JSON.stringify(duplicateTuple.materialization.resources),
    );
    badStyle.fonts[0].style = 'oblique';
    const styleRequest = validRequest();
    styleRequest.materialization.resources = badStyle;
    expect(preflightSceneRasterizerRequest(styleRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input' },
    });

    const duplicateIds = JSON.parse(
      JSON.stringify(
        createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: [],
          images: [
            {
              id: 'a',
              mimeType: 'image/png',
              width: 1,
              height: 1,
              bytes: [1],
            },
            {
              id: 'b',
              mimeType: 'image/png',
              width: 1,
              height: 1,
              bytes: [2],
            },
          ],
          tokenSets: [],
          themes: [],
          themeGroups: [],
          activeThemes: [],
        }),
      ),
    );
    duplicateIds.images[1].id = 'a';
    const { contentHash: _oldHash, ...duplicatePayload } =
      duplicateIds.images[1];
    duplicateIds.images[1].contentHash = hashNativeSceneResourceEntry(
      'image',
      duplicatePayload,
    );
    const duplicateIdRequest = validRequest();
    duplicateIdRequest.materialization.resources = duplicateIds;
    expect(preflightSceneRasterizerRequest(duplicateIdRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid-input' },
    });
  });

  it('accepts current polygon, star, and radial-shape schemas', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon');
    polygon.id = 'polygon';
    polygon.name = 'polygon';
    graph.addNode(polygon);
    graph.updateComponent('polygon', 'radialShape', { pointCount: 7 });
    const star = createNode('star');
    star.id = 'star';
    star.name = 'star';
    graph.addNode(star);
    graph.updateComponent('star', 'radialShape', {
      pointCount: 9,
      innerRatio: 0.35,
    });
    const snapshot = encodeNativeSceneSnapshot(graph, ['polygon', 'star']);
    const request = validRequest();
    request.materialization.snapshot = snapshot;
    request.materialization.snapshotHash = hashNativeSceneSnapshot(snapshot);

    const result = preflightSceneRasterizerRequest(request);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.nodeIds).toEqual(['polygon', 'star']);
  });

  it('completes preflight for a prebuilt 10,000-node materialization inside the default wall-time contract', () => {
    const request = validRequest();
    request.materialization.snapshot = TEN_THOUSAND_NODE_SNAPSHOT;
    request.materialization.snapshotHash = TEN_THOUSAND_NODE_SNAPSHOT_HASH;

    const start = performance.now();
    const result = preflightSceneRasterizerRequest(request);
    const elapsedMs = performance.now() - start;
    expect(result.ok).toBe(true);
    expect(elapsedMs).toBeLessThan(CANDIDATE_RENDER_LIMITS.defaultWallTimeMs);
  });
});

it.each([
  ['latin', 'latin-ext'],
  [undefined, 'latin-ext'],
])(
  'admits distinct physical subsets %j of one logical font tuple',
  (...subsets) => {
    const request = validRequest();
    request.materialization.resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: subsets.map((subsetTag, index) => ({
        id: `inter-${index}`,
        family: 'Inter',
        weight: 400,
        style: 'normal' as const,
        bytes: [index + 1],
        ...(subsetTag === undefined ? {} : { subsetTag }),
      })),
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    expect(preflightSceneRasterizerRequest(request)).toMatchObject({
      ok: true,
    });
  },
);

it('rejects duplicate physical font identity for subset latin', () => {
  const request = validRequest();
  request.materialization.resources = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: ['a', 'b'].map((id, index) => ({
      id,
      family: 'Inter',
      weight: 400,
      style: 'normal' as const,
      bytes: [index + 1],
      subsetTag: 'latin',
    })),
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  expect(preflightSceneRasterizerRequest(request)).toMatchObject({
    ok: false,
    error: {
      kind: 'invalid-input',
      field: 'request.materialization.resources.fonts[1]',
    },
  });
});

it('validates and owns optional selection fitting before allocating a host', () => {
  const framing = { kind: 'fit-selection', maxEdgePx: 1568, maxScale: 2 };
  const admitted = preflightSceneRasterizerRequest({
    ...validRequest(),
    framing,
  });
  expect(admitted.ok).toBe(true);
  if (!admitted.ok) throw new Error('expected admission');
  framing.maxEdgePx = 10;
  expect(admitted.value.framing).toEqual({
    kind: 'fit-selection',
    maxEdgePx: 1568,
    maxScale: 2,
  });
  expect(Object.isFrozen(admitted.value.framing)).toBe(true);
  for (const bad of [
    { kind: 'other', maxEdgePx: 100, maxScale: 2 },
    { kind: 'fit-selection', maxEdgePx: 100, maxScale: 2, extra: true },
    { kind: 'fit-selection', maxEdgePx: 0, maxScale: 2 },
    { kind: 'fit-selection', maxEdgePx: 8193, maxScale: 2 },
    { kind: 'fit-selection', maxEdgePx: Number.NaN, maxScale: 2 },
    { kind: 'fit-selection', maxEdgePx: 100, maxScale: 9 },
  ])
    expect(
      preflightSceneRasterizerRequest({ ...validRequest(), framing: bad }),
    ).toMatchObject({ ok: false });
});

it('reports bounded preflight phases without snapshot or binary contents', () => {
  const trace = installDevTrace();
  try {
    expect(preflightSceneRasterizerRequest(validRequest()).ok).toBe(true);
    const phases = trace.entries.filter(
      (entry) => entry.event === 'design-agent.raster-preflight-phase',
    );
    expect(phases.map((entry) => entry.details.operation)).toEqual([
      'input-shape',
      'snapshot-parse',
      'resource-decode',
      'snapshot-hash',
      'resource-collect',
    ]);
    for (const phase of phases) {
      expect(phase.details.elapsedMs).toEqual(expect.any(Number));
      expect(Object.keys(phase.details).sort()).toEqual([
        'elapsedMs',
        'operation',
        'requestElapsedMs',
        'requestId',
      ]);
    }
  } finally {
    trace.dispose();
  }
});

it('checks certified byte lengths without reflecting over each owned byte, but inspects raw wire bytes', () => {
  const base = validRequest();
  const resources = createNativeSceneResourceBundle({
    ...base.materialization.resources,
    fonts: [
      {
        id: 'test',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: createCanonicalByteArray(new Uint8Array([1, 2, 255]), 3),
      },
    ],
  });
  const owned = resources.fonts[0]!.bytes;
  const raw = structuredClone(resources);
  const rawBytes = raw.fonts[0]!.bytes;
  const originalOwnKeys = Reflect.ownKeys;
  const originalDescriptor = Object.getOwnPropertyDescriptor;
  let ownedKeys = 0;
  let ownedByteDescriptors = 0;
  let rawKeys = 0;
  let rawByteDescriptors = 0;
  const keys = vi.spyOn(Reflect, 'ownKeys').mockImplementation((value) => {
    if (value === owned) ownedKeys++;
    if (value === rawBytes) rawKeys++;
    return originalOwnKeys(value);
  });
  const descriptors = vi
    .spyOn(Object, 'getOwnPropertyDescriptor')
    .mockImplementation((value, key) => {
      if (String(key) !== 'length') {
        if (value === owned) ownedByteDescriptors++;
        if (value === rawBytes) rawByteDescriptors++;
      }
      return originalDescriptor(value, key);
    });
  try {
    expect(
      preflightSceneRasterizerRequest({
        ...base,
        materialization: { ...base.materialization, resources },
      }).ok,
    ).toBe(true);
    expect(ownedKeys).toBe(0);
    expect(ownedByteDescriptors).toBe(0);
    expect(
      preflightSceneRasterizerRequest({
        ...base,
        materialization: { ...base.materialization, resources: raw },
      }).ok,
    ).toBe(true);
    expect(rawKeys).toBeGreaterThan(0);
    expect(rawByteDescriptors).toBeGreaterThan(0);
    const read = vi.fn(() => 1);
    Object.defineProperty(rawBytes, '0', { enumerable: true, get: read });
    expect(
      preflightSceneRasterizerRequest({
        ...base,
        materialization: { ...base.materialization, resources: raw },
      }),
    ).toMatchObject({ ok: false, error: { kind: 'invalid-input' } });
    expect(read).not.toHaveBeenCalled();
  } finally {
    keys.mockRestore();
    descriptors.mockRestore();
  }
});

it('retains the snapshot layout context for a descendant selection only when explicitly requested', () => {
  const request = { ...validRequest(), selection: { rootIds: ['child'] } };
  expect(preflightSceneRasterizerRequest(request).ok).toBe(false);
  const result = preflightSceneRasterizerRequest({
    ...request,
    layoutContext: 'snapshot',
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.kind);
  expect(result.value.selection.rootIds).toEqual(['child']);
  expect(result.value.nodeIds).toEqual(['child', 'root']);
  expect(
    result.value.snapshot.nodes.find((node) => node.id === 'child')?.parentId,
  ).toBe('root');
  expect(
    preflightSceneRasterizerRequest({ ...request, layoutContext: 'unknown' })
      .ok,
  ).toBe(false);
  expect(
    preflightSceneRasterizerRequest({
      ...request,
      layoutContext: 'snapshot',
      selection: { rootIds: ['foreign'] },
    }).ok,
  ).toBe(false);
});
