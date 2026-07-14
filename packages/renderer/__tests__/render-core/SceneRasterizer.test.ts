import {
  createNativeSceneResourceBundle,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import {
  preflightSceneRasterizerRequest,
  type SceneRasterizer,
  type SceneRasterizerHost,
  type SceneRasterizerRequest,
  type SceneRasterizerResult,
} from '../../src/render-core/SceneRasterizer';
import { CANDIDATE_RENDER_LIMITS } from '../../src/render-core/candidateRenderLimits';

function snapshot(rootIds: readonly string[] = ['root']): NativeSceneSnapshotV1 {
  return {
    schemaVersion: 1,
    nodes: [
      {
        id: 'root',
        type: 'rect',
        name: 'Root',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 20, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      },
    ],
    rootIds,
  };
}

function resources(): NativeSceneResourceBundleV1 {
  return createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [],
    images: [],
    variableSets: [],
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
      scale: 1,
      width: 10,
      height: 20,
      contentsOnly: true,
      background: { kind: 'transparent' },
      maxOutputBytes: CANDIDATE_RENDER_LIMITS.maxOutputBytes,
    },
    timeoutMs: CANDIDATE_RENDER_LIMITS.defaultWallTimeMs,
    ...overrides,
  };
}

function resourcesWithHostileHash(bytes: number[], onHash: () => void): NativeSceneResourceBundleV1 {
  const font = { id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes } as Record<string, unknown>;
  Object.defineProperty(font, 'contentHash', { enumerable: true, get: onHash });
  return { ...resources(), fonts: [font] } as unknown as NativeSceneResourceBundleV1;
}

describe('SceneRasterizer contract preflight', () => {
  it.each([
    ['null', null],
    ['primitive', 1],
    ['unknown field', { ...request(), extra: true }],
    ['symbol field', Object.assign(request(), { [Symbol('extra')]: true })],
    ['inherited request', Object.assign(Object.create({ inherited: true }), request())],
    ['malformed signal', { ...request(), signal: { aborted: false } }],
    ['throwing signal-like object', {
      ...request(),
      signal: {
        aborted: false,
        addEventListener() { throw new Error('hostile add'); },
        removeEventListener() { throw new Error('hostile remove'); },
      },
    }],
    ['proxied native signal', {
      ...request(),
      signal: new Proxy(new AbortController().signal, {}),
    }],
  ])('is total for hostile request boundary shapes: %s', (_label, input) => {
    expect(() => preflightSceneRasterizerRequest(input as never)).not.toThrow();
    expect(preflightSceneRasterizerRequest(input as never)).toMatchObject({
      ok: false,
      errors: [{ code: 'invalid-request' }],
    });
  });

  it('rejects accessor-backed request layers without invoking their getters', () => {
    let invoked = 0;
    const input = request() as unknown as Record<string, unknown>;
    Object.defineProperty(input, 'options', {
      enumerable: true,
      get() {
        invoked++;
        throw new Error('must not run');
      },
    });

    const result = preflightSceneRasterizerRequest(input as never);
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'invalid-request' }] });
    expect(invoked).toBe(0);
  });

  it.each(['options', 'background', 'resource'] as const)(
    'rejects an accessor at the %s layer without invoking it',
    (layer) => {
      let invoked = 0;
      const getter = {
        enumerable: true,
        get() {
          invoked++;
          throw new Error('must not run');
        },
      } as const;
      const input = request() as unknown as Record<string, unknown>;
      if (layer === 'options') Object.defineProperty(input.options, 'scale', getter);
      if (layer === 'background') {
        Object.defineProperty(
          (input.options as SceneRasterizerRequest['options']).background,
          'kind',
          getter,
        );
      }
      if (layer === 'resource') {
        const font = { id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes: [1] };
        Object.defineProperty(font, 'contentHash', getter);
        input.resources = { ...(input.resources as object), fonts: [font] };
      }

      const result = preflightSceneRasterizerRequest(input);
      expect(result).toMatchObject({ ok: false, errors: [{ code: 'invalid-request' }] });
      expect(invoked).toBe(0);
    },
  );

  it('accepts a native AbortSignal without cloning or freezing it', () => {
    const signal = new AbortController().signal;
    const result = preflightSceneRasterizerRequest(request({ signal }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.signal).toBe(signal);
    expect(Object.isFrozen(signal)).toBe(false);
  });

  it('maps reflection failures from proxies to invalid-request', () => {
    const hostile = new Proxy(request(), {
      ownKeys() {
        throw new Error('reflection denied');
      },
    });
    expect(() => preflightSceneRasterizerRequest(hostile)).not.toThrow();
    expect(preflightSceneRasterizerRequest(hostile)).toMatchObject({
      ok: false,
      errors: [{ code: 'invalid-request' }],
    });
  });

  it('rejects the raw node bound before scanning node entries', () => {
    let invoked = 0;
    const hostileNode = {};
    Object.defineProperty(hostileNode, 'id', {
      enumerable: true,
      get() {
        invoked++;
        throw new Error('must not scan');
      },
    });
    const nodes = Array.from(
      { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes + 1 },
      () => hostileNode,
    );
    const result = preflightSceneRasterizerRequest(request({
      snapshot: { ...snapshot(), nodes } as never,
    }));
    expect(result.ok).toBe(false);
    expect(invoked).toBe(0);
    if (!result.ok) expect(result.errors).toContainEqual(expect.objectContaining({
      code: 'limit-exceeded',
    }));
  });

  it('bounds the complete canonical resource DTO before decoding or hashing', () => {
    const shared = 'x'.repeat(16_384);
    const variables = Object.fromEntries(
      Array.from({ length: 4_100 }, (_, index) => [
        `token.${index}`,
        { name: shared, type: 'number', value: { type: 'number', source: '1' } },
      ]),
    );
    const oversized = {
      ...resources(),
      variableSets: [{ id: 'set', name: 'Set', variables }],
    } as unknown as NativeSceneResourceBundleV1;

    const result = preflightSceneRasterizerRequest(request({ resources: oversized }));
    expect(result).toMatchObject({
      ok: false,
      errors: [{ code: 'limit-exceeded', limit: 'maxInputResourceBytes' }],
    });
  });

  it.each([
    { roots: [], code: 'invalid-root' },
    { roots: ['missing'], code: 'invalid-root' },
    { roots: ['root', 'root'], code: 'invalid-root' },
  ] as const)('rejects invalid roots %#', ({ roots, code }) => {
    const result = preflightSceneRasterizerRequest(request({ snapshot: snapshot(roots) }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((error) => error.code)).toContain(code);
  });

  it.each([
    { options: { contentsOnly: 'yes' }, message: /contentsOnly/ },
    { options: { background: { kind: 'transparent', rgba: 0 } }, message: /background/ },
    { options: { background: { kind: 'solid' } }, message: /background/ },
    { options: { background: { kind: 'solid', rgba: -1 } }, message: /rgba/ },
    { options: { background: { kind: 'solid', rgba: 0x1_0000_0000 } }, message: /rgba/ },
    { options: { background: { kind: 'pattern' } }, message: /background/ },
    { options: { extra: true }, message: /unknown field/ },
  ])('runtime-validates exact raster options %#', ({ options, message }) => {
    const input = request();
    const result = preflightSceneRasterizerRequest({
      ...input,
      options: { ...input.options, ...options } as SceneRasterizerRequest['options'],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.message).toMatch(message);
  });

  it.each([
    { snapshot: snapshot([]) },
    { snapshot: snapshot(['missing']) },
    { options: { scale: 0 } },
    { options: { contentsOnly: 'yes' } },
    { options: { background: { kind: 'solid', rgba: -1 } } },
    { timeoutMs: 0 },
  ])('completes cheap preflight before inspecting resource hashes %#', (override) => {
    let inspected = false;
    const input = request();
    const result = preflightSceneRasterizerRequest({
      ...input,
      ...override,
      options: {
        ...input.options,
        ...('options' in override ? override.options : {}),
      } as SceneRasterizerRequest['options'],
      resources: resourcesWithHostileHash([1], () => { inspected = true; }),
    });
    expect(result.ok).toBe(false);
    expect(inspected).toBe(false);
  });

  it('maps a per-entry content hash mismatch to a typed error', () => {
    const valid = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [
        { id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes: [1] },
      ],
      images: [],
      variableSets: [],
      variableModes: [],
      variableCollections: [],
      activeVariableModes: [],
    });
    const tampered = JSON.parse(JSON.stringify(valid));
    tampered.fonts[0].bytes[0] = 2;

    const result = preflightSceneRasterizerRequest(request({ resources: tampered }));
    expect(result).toMatchObject({
      ok: false,
      errors: [{ code: 'resource-hash-mismatch', resourceKind: 'font', id: 'font' }],
    });
  });

  it('rejects duplicate font tuple resources even when their ids differ', () => {
    const duplicate = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [
        { id: 'font-a', family: 'Inter', weight: 400, style: 'normal', bytes: [1] },
        { id: 'font-b', family: 'Inter', weight: 400, style: 'normal', bytes: [2] },
      ],
      images: [], variableSets: [], variableModes: [], variableCollections: [],
      activeVariableModes: [],
    });
    const result = preflightSceneRasterizerRequest(request({ resources: duplicate }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'duplicate-resource', resourceKind: 'font' }),
      ]));
    }
  });

  it('does not collide colon-containing active variable mode identities', () => {
    const bundle = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [], images: [], variableSets: [],
      variableModes: [
        { id: 'b:c', name: 'Nested', group: 'Group', selectedSets: [] },
        { id: 'c', name: 'Colon', group: 'Group', selectedSets: [] },
      ],
      variableCollections: [
        { id: 'a', name: 'A', modeIds: ['b:c'] },
        { id: 'a:b', name: 'AB', modeIds: ['c'] },
      ],
      activeVariableModes: [
        { collectionId: 'a', modeId: 'b:c' },
        { collectionId: 'a:b', modeId: 'c' },
      ],
    });

    expect(preflightSceneRasterizerRequest(request({ resources: bundle })).ok).toBe(true);
  });

  it('rejects an oversized resource count before inspecting or hashing entries', () => {
    let inspected = false;
    const hostileEntry = {};
    Object.defineProperty(hostileEntry, 'id', {
      enumerable: true,
      get() {
        inspected = true;
        throw new Error('entry should not be inspected');
      },
    });
    const oversized = {
      ...resources(),
      fonts: Array.from({ length: CANDIDATE_RENDER_LIMITS.maxResources + 1 }, () => hostileEntry),
    } as unknown as NativeSceneResourceBundleV1;

    const result = preflightSceneRasterizerRequest(request({ resources: oversized }));
    expect(result.ok).toBe(false);
    expect(inspected).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'limit-exceeded', limit: 'maxResources' }),
      ]));
    }
  });

  it('rejects oversized aggregate bytes before inspecting a hostile hash', () => {
    let inspected = false;
    const sparseBytes: number[] = [];
    sparseBytes.length = CANDIDATE_RENDER_LIMITS.maxInputResourceBytes + 1;
    const result = preflightSceneRasterizerRequest(request({
      resources: resourcesWithHostileHash(sparseBytes, () => { inspected = true; }),
    }));
    expect(result.ok).toBe(false);
    expect(inspected).toBe(false);
    if (!result.ok) expect(result.errors).toContainEqual(expect.objectContaining({
      code: 'limit-exceeded', limit: 'maxInputResourceBytes',
    }));
  });

  it.each([
    ['font', 'style', 'oblique'],
    ['image', 'mimeType', 'image/svg+xml'],
  ] as const)('reports unsupported %s resource kinds', (kind, field, value) => {
    const bundle = JSON.parse(JSON.stringify(resources()));
    if (kind === 'font') {
      const valid = createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [{ id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes: [1] }],
        images: [], variableSets: [], variableModes: [], variableCollections: [],
        activeVariableModes: [],
      });
      const font = JSON.parse(JSON.stringify(valid.fonts[0]));
      font[field] = value;
      bundle.fonts.push(font);
    } else {
      bundle.images.push({
        id: 'image', mimeType: value, width: 1, height: 1, bytes: [1],
        contentHash: `sha256:${'0'.repeat(64)}`,
      });
    }

    const result = preflightSceneRasterizerRequest(request({ resources: bundle }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'unsupported-resource', resourceKind: kind }),
        ]),
      );
    }
  });

  it('does not mutate or alias request-owned scene data', () => {
    const input = request();
    const before = JSON.stringify(input);
    const result = preflightSceneRasterizerRequest(input);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
    if (!result.ok) return;
    expect(result.request).not.toBe(input);
    expect(result.request.snapshot).not.toBe(input.snapshot);
    expect(result.request.resources).not.toBe(input.resources);
    expect(result.request.options).not.toBe(input.options);
    expect(Object.isFrozen(result.request)).toBe(true);
    expect(Object.isFrozen(result.request.snapshot.rootIds)).toBe(true);
  });

  it('defines Task 3 host, cancellation, artifact identity, hash, and typed diagnostics', () => {
    const host: SceneRasterizerHost = {
      rendererId: 'render-core',
      buildId: 'test-build',
      metadata: {
        backend: 'wasm-webgl2',
        devicePixelRatio: 1,
        colorProfile: 'srgb',
        resourceTrace: [],
        variableStateHash: `sha256:${'b'.repeat(64)}`,
        activeVariableModes: [],
      },
      registerResources: async () => [],
      exportRoot: async () => ({ value: 'root', diagnostics: [] }),
      encodePng: async () => ({
        pngBytes: new Uint8Array([137, 80, 78, 71]),
        width: 10,
        height: 20,
        diagnostics: [
          { code: 'missing-resource', resourceKind: 'image', id: 'missing' },
          { code: 'lossy-rendering', feature: 'color-font' },
        ],
      }),
      dispose: async () => {},
    };
    const rasterizer: SceneRasterizer = {
      rasterize: async (_request): Promise<SceneRasterizerResult> => ({
        ok: true,
        artifact: {
          pngBytes: new Uint8Array([137, 80, 78, 71]),
          sha256: `sha256:${'a'.repeat(64)}`,
          width: 10,
          height: 20,
          rendererId: host.rendererId,
          buildId: host.buildId,
          metadata: host.metadata,
          rootIds: request().snapshot.rootIds,
          options: request().options,
        },
        diagnostics: [],
      }),
    };
    expect(host.encodePng).toBeTypeOf('function');
    expect(rasterizer.rasterize).toBeTypeOf('function');
  });
});
