import fc from 'fast-check';
import { createNativeSceneResourceBundle, type NativeSceneSnapshotV1 } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import {
  createSceneRasterizer,
  type SceneRasterizerHostSession,
} from '../../../src/render-core/createSceneRasterizer';
import type { SceneRasterizerRequest } from '../../../src/render-core/SceneRasterizer';

const HASH = `sha256:${'b'.repeat(64)}`;
const EMPTY_RESOURCES = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [], images: [], variableSets: [], variableModes: [], variableCollections: [],
  activeVariableModes: [],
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
});
