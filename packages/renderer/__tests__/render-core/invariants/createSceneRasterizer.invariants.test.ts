import fc from 'fast-check';
import {
  createNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSceneRasterizer,
  type SceneRasterizerHostSession,
} from '../../../src/render-core/createSceneRasterizer';
import type { SceneRasterizerRequest } from '../../../src/render-core/SceneRasterizer';
import { CANDIDATE_RENDER_LIMITS } from '../../../src/render-core/candidateRenderLimits';

const HASH = `sha256:${'b'.repeat(64)}`;
const EMPTY_RESOURCES = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [], images: [], variableSets: [], variableModes: [], variableCollections: [],
  activeVariableModes: [],
});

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

async function flushMicrotasks(count = 30): Promise<void> {
  for (let index = 0; index < count; index++) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
});

function snapshot(rootIds: readonly string[]): NativeSceneSnapshotV1 {
  return {
    schemaVersion: 1,
    nodes: rootIds.map((id) => ({
      id,
      type: 'rect' as const,
      name: id,
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' as const },
      },
    })),
    rootIds,
  };
}

function request(rootIds: readonly string[], options: SceneRasterizerRequest['options']): SceneRasterizerRequest {
  return { snapshot: snapshot(rootIds), resources: EMPTY_RESOURCES, options, timeoutMs: 1_000 };
}

function deterministicSession(): SceneRasterizerHostSession {
  return {
    rendererId: 'fake',
    buildId: 'deterministic',
    metadata: {
      backend: 'fake',
      devicePixelRatio: 1,
      colorProfile: 'srgb',
      resourceTrace: [],
      variableStateHash: HASH,
      activeVariableModes: [],
    },
    registerResources: async () => [],
    exportRoot: async ({ rootId }) => ({ value: new TextEncoder().encode(rootId), diagnostics: [] }),
    encodePng: async (roots, options) => ({
      pngBytes: Uint8Array.from([
        roots.length,
        ...roots.flatMap(({ value }) => [...value as Uint8Array]),
        options.contentsOnly ? 1 : 0,
      ]),
      width: options.width,
      height: options.height,
      diagnostics: [],
    }),
    dispose: async () => {},
  };
}

describe('createSceneRasterizer invariants', () => {
  it('enforces scale-adjusted dimension and pixel boundaries at the exact +/-1 edge', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: CANDIDATE_RENDER_LIMITS.maxScale }),
      fc.constantFrom(0, 1),
      async (scale, delta) => {
        const width = Math.floor(CANDIDATE_RENDER_LIMITS.maxDimension / scale) + delta;
        const create = vi.fn(async () => deterministicSession());
        const rasterizer = createSceneRasterizer({ hostFactory: { create }, hash: async () => HASH });
        const result = await rasterizer.rasterize(request(['root'], {
          scale,
          width,
          height: 1,
          contentsOnly: true,
          background: { kind: 'transparent' },
          maxOutputBytes: 1024,
        }));

        expect(result.ok).toBe(delta === 0);
        expect(create).toHaveBeenCalledTimes(delta === 0 ? 1 : 0);
      },
    ), { numRuns: 24 });

    await fc.assert(fc.asyncProperty(fc.constantFrom(0, 1), async (delta) => {
      const create = vi.fn(async () => deterministicSession());
      const rasterizer = createSceneRasterizer({ hostFactory: { create }, hash: async () => HASH });
      const result = await rasterizer.rasterize(request(['root'], {
        scale: 1,
        width: 8_000,
        height: 8_000 + delta,
        contentsOnly: true,
        background: { kind: 'transparent' },
        maxOutputBytes: 1024,
      }));

      expect(result.ok).toBe(delta === 0);
      expect(create).toHaveBeenCalledTimes(delta === 0 ? 1 : 0);
    }), { numRuns: 8 });
  });

  it('identical canonical inputs produce exact same bytes, hash, and result without input mutation', async () => {
    await fc.assert(fc.asyncProperty(
      fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 1, maxLength: 5 }),
      fc.record({
        scale: fc.integer({ min: 1, max: 4 }),
        width: fc.integer({ min: 1, max: 64 }),
        height: fc.integer({ min: 1, max: 64 }),
        contentsOnly: fc.boolean(),
        solid: fc.boolean(),
      }),
      async (rootIds, generated) => {
        const options: SceneRasterizerRequest['options'] = {
          scale: generated.scale,
          width: generated.width,
          height: generated.height,
          contentsOnly: generated.contentsOnly,
          background: generated.solid
            ? { kind: 'solid', rgba: 0x10203040 }
            : { kind: 'transparent' },
          maxOutputBytes: 1024,
        };
        const input = request(rootIds, options);
        const before = JSON.stringify(input);
        const rasterizer = createSceneRasterizer({
          hostFactory: { create: async () => deterministicSession() },
          hash: async () => HASH,
        });

        const first = await rasterizer.rasterize(input);
        const second = await rasterizer.rasterize(input);

        expect(first).toEqual(second);
        expect(JSON.stringify(input)).toBe(before);
        if (first.ok && second.ok) {
          expect(first.artifact.pngBytes).toEqual(second.artifact.pngBytes);
          expect(first.artifact.sha256).toBe(HASH);
          expect(first.artifact.rootIds).toEqual(rootIds);
          expect(first.artifact.rootIds).not.toBe(rootIds);
        }
      },
    ), { numRuns: 40 });
  });

  it('every generated cancellation stage returns cancelled and disposes exactly once', async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('register', 'export', 'encode', 'hash'),
      async (stage) => {
        const controller = new AbortController();
        let disposals = 0;
        const session = deterministicSession();
        const abortAt = <T>(name: typeof stage, value: T): T => {
          if (stage === name) controller.abort();
          return value;
        };
        const rasterizer = createSceneRasterizer({
          hostFactory: {
            create: async () => ({
              ...session,
              registerResources: async () => abortAt('register', []),
              exportRoot: async ({ rootId }) => abortAt('export', { value: rootId, diagnostics: [] }),
              encodePng: async () => abortAt('encode', {
                pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
              }),
              dispose: async () => { disposals++; },
            }),
          },
          hash: async () => abortAt('hash', HASH),
        });
        const result = await rasterizer.rasterize({
          ...request(['root'], {
            scale: 1, width: 1, height: 1, contentsOnly: true,
            background: { kind: 'transparent' }, maxOutputBytes: 10,
          }),
          signal: controller.signal,
        });

        expect(result).toMatchObject({ ok: false, errors: [{ code: 'cancelled' }] });
        expect(disposals).toBe(1);
      },
    ), { numRuns: 20 });
  });

  it('timeout schedules never publish and handle every late resolution or rejection', async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('decode', 'create', 'register', 'export', 'encode', 'hash', 'dispose'),
      fc.constantFrom('resolve', 'reject'),
      async (stage, lateOutcome) => {
        vi.useFakeTimers();
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
        process.on('unhandledRejection', onUnhandled);
        const rootIds = ['root'];
        const graph = decodeNativeSceneSnapshot(snapshot(rootIds));
        const pendingStage = deferred<unknown>();
        let disposeCalls = 0;
        let encodeCalls = 0;
        const base = deterministicSession();
        const session: SceneRasterizerHostSession = {
          ...base,
          registerResources: async () => stage === 'register' ? pendingStage.promise as Promise<never> : [],
          exportRoot: async ({ rootId }) => stage === 'export'
            ? pendingStage.promise as Promise<never>
            : { value: rootId, diagnostics: [] },
          encodePng: async () => {
            encodeCalls++;
            return stage === 'encode'
              ? pendingStage.promise as Promise<never>
              : { pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [] };
          },
          dispose: async () => {
            disposeCalls++;
            if (stage === 'dispose') await pendingStage.promise;
          },
        };
        const create = vi.fn(async () => stage === 'create'
          ? pendingStage.promise as Promise<SceneRasterizerHostSession>
          : session);
        const rasterizer = createSceneRasterizer({
          decodeSnapshot: stage === 'decode'
            ? async () => pendingStage.promise as Promise<typeof graph>
            : async () => graph,
          hostFactory: { create },
          hash: async () => stage === 'hash' ? pendingStage.promise as Promise<string> : HASH,
        });
        let result: Awaited<ReturnType<typeof rasterizer.rasterize>> | undefined;
        try {
          const rendering = rasterizer.rasterize({
            ...request(rootIds, {
              scale: 1, width: 1, height: 1, contentsOnly: true,
              background: { kind: 'transparent' }, maxOutputBytes: 10,
            }),
            timeoutMs: 5,
          });
          void rendering.then((value) => { result = value; });
          await vi.advanceTimersByTimeAsync(0);
          await flushMicrotasks(100);
          await vi.advanceTimersByTimeAsync(5);
          await flushMicrotasks();

          expect(result).toMatchObject({ ok: false, errors: [{ code: 'timeout', timeoutMs: 5 }] });
          expect(disposeCalls).toBe(stage === 'decode' || stage === 'create' ? 0 : 1);
          const encodeCallsAtSettlement = encodeCalls;

          if (lateOutcome === 'reject') pendingStage.reject(new Error(`late ${stage} rejection`));
          else if (stage === 'decode') pendingStage.resolve(graph);
          else if (stage === 'create') pendingStage.resolve(session);
          else if (stage === 'register') pendingStage.resolve([]);
          else if (stage === 'export') pendingStage.resolve({ value: 'root', diagnostics: [] });
          else if (stage === 'encode') pendingStage.resolve({
            pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
          });
          else if (stage === 'hash') pendingStage.resolve(HASH);
          else pendingStage.resolve(undefined);
          await flushMicrotasks();

          expect(result).toMatchObject({ ok: false, errors: [{ code: 'timeout' }] });
          expect(encodeCalls).toBe(encodeCallsAtSettlement);
          const expectedDisposals = stage === 'decode'
            ? 0
            : stage === 'create'
              ? lateOutcome === 'resolve' ? 1 : 0
              : 1;
          expect(disposeCalls).toBe(expectedDisposals);
          expect(unhandled).toEqual([]);
          await rendering;
        } finally {
          process.off('unhandledRejection', onUnhandled);
          if (lateOutcome === 'reject') pendingStage.promise.catch(() => {});
          vi.useRealTimers();
        }
      },
    ), { numRuns: 28 });
  });

  it('monotonic deadline schedules reject synchronous overruns at every runtime boundary', async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('decode', 'create', 'register', 'export', 'encode', 'hash', 'dispose'),
      async (stage) => {
        let now = 0;
        const overrun = <T>(name: typeof stage, value: T): T => {
          if (stage === name) now = 6;
          return value;
        };
        const graph = decodeNativeSceneSnapshot(snapshot(['root']));
        const base = deterministicSession();
        const rasterizer = createSceneRasterizer({
          now: () => now,
          decodeSnapshot: () => overrun('decode', graph),
          hostFactory: {
            create: () => overrun('create', {
              ...base,
              registerResources: () => overrun('register', []),
              exportRoot: ({ rootId }) => overrun('export', { value: rootId, diagnostics: [] }),
              encodePng: () => overrun('encode', {
                pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
              }),
              dispose: () => { overrun('dispose', undefined); },
            }),
          },
          hash: async () => overrun('hash', HASH),
        });

        const result = await rasterizer.rasterize({
          ...request(['root'], {
            scale: 1, width: 1, height: 1, contentsOnly: true,
            background: { kind: 'transparent' }, maxOutputBytes: 10,
          }),
          timeoutMs: 5,
        });

        expect(result).toMatchObject({ ok: false, errors: [{ code: 'timeout', timeoutMs: 5 }] });
      },
    ), { numRuns: 28 });
  });

  it('rejects generated malformed host envelopes and diagnostics', async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom(
        'register-accessor',
        'register-extra',
        'export-accessor',
        'export-proxy-extra',
        'export-symbol',
        'encode-prototype',
        'encode-extra',
      ),
      async (variant) => {
        let getterCalls = 0;
        const base = deterministicSession();
        const badDiagnostic = { code: 'lossy-rendering', feature: 'x', extra: true };
        let exported: Record<PropertyKey, unknown> = { value: 'root', diagnostics: [] };
        const encoded: Record<PropertyKey, unknown> = {
          pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
        };
        if (variant === 'export-accessor') {
          Object.defineProperty(exported, 'value', {
            enumerable: true,
            get: () => {
              getterCalls++;
              return 'root';
            },
          });
        }
        if (variant === 'export-symbol') exported[Symbol('extra')] = true;
        if (variant === 'export-proxy-extra') {
          exported = new Proxy({ ...exported, extra: true }, {
            get: (target, key, receiver) => {
              if (key !== 'then') getterCalls++;
              return Reflect.get(target, key, receiver);
            },
          });
        }
        if (variant === 'encode-prototype') Object.setPrototypeOf(encoded, { inherited: true });
        if (variant === 'encode-extra') encoded.extra = true;
        const registerResult: unknown = variant === 'register-accessor'
          ? Object.defineProperty([], '0', {
            enumerable: true,
            get: () => {
              getterCalls++;
              return badDiagnostic;
            },
          })
          : [badDiagnostic];
        const rasterizer = createSceneRasterizer({
          hostFactory: {
            create: async () => ({
              ...base,
              registerResources: async () => variant.startsWith('register') ? registerResult as never : [],
              exportRoot: async () => variant.startsWith('export') ? exported as never : { value: 'root', diagnostics: [] },
              encodePng: async () => variant.startsWith('encode') ? encoded as never : {
                pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
              },
            }),
          },
          hash: async () => HASH,
        });

        const result = await rasterizer.rasterize(request(['root'], {
          scale: 1, width: 1, height: 1, contentsOnly: true,
          background: { kind: 'transparent' }, maxOutputBytes: 10,
        }));

        expect(result).toMatchObject({ ok: false, errors: [{ code: 'host-error' }] });
        expect(getterCalls).toBe(0);
      },
    ), { numRuns: 24 });
  });
});
