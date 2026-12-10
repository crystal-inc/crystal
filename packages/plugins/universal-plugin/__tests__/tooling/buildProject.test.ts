import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorizeRpcRequest } from '@crystal/plugin-runtime';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { buildUniversalPlugin } from '@crystal/universal-plugin/tooling';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('buildUniversalPlugin', () => {
  it('the actual compiled Golden source stages the frame, nested title and variables through pinned guest RPC', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-golden-execution-'));
    temporaryRoots.push(root);
    const output = join(root, 'generated');
    const manifest: PluginManifest = {
      manifestVersion: 1,
      id: 'golden.universal',
      name: 'Golden universal plugin',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: ['document.write', 'tokens.write'],
    };
    expect(
      authorizeRpcRequest({
        method: 'document.selection',
        params: null,
        declaredPermissions: manifest.permissions,
        grantedPermissions: manifest.permissions,
      }),
    ).toMatchObject({ ok: true });
    expect(
      authorizeRpcRequest({
        method: 'document.hydrate',
        params: { nodeIds: [] },
        declaredPermissions: manifest.permissions,
        grantedPermissions: manifest.permissions,
      }),
    ).toMatchObject({ ok: true });
    await buildUniversalPlugin({
      sourceEntry: fileURLToPath(
        new URL('../../fixtures/golden/source/main.ts', import.meta.url),
      ),
      outputDirectory: output,
      manifest,
      description: 'Crystal universal plugin compatibility fixture.',
      figmaPluginId: '__FIGMA_PLUGIN_ID__',
      figmaPluginIdStatus: 'fixture-placeholder',
    });
    const loaderPath = fileURLToPath(
      new URL(
        '../../../plugin-runtime/src/web/generated/quickjsGuestLoader.ts',
        import.meta.url,
      ),
    );
    const loader = (await import(loaderPath)) as {
      loadQuickJsGuest(bytes: Uint8Array): Promise<{
        start(program: {
          entryModule: string;
          modules: Record<string, string>;
        }): { status: string; rpcCalls?: readonly unknown[] };
        resolve(
          sequence: number,
          ok: boolean,
          payload: unknown,
        ): { status: string; rpcCalls?: readonly unknown[] };
        stop(): unknown;
      }>;
    };
    const guest = await loader.loadQuickJsGuest(
      await readFile(
        new URL(
          '../../../plugin-runtime/src/web/generated/quickjsGuest.wasm',
          import.meta.url,
        ),
      ),
    );
    try {
      expect(
        guest.start({
          entryModule: 'main.js',
          modules: {
            'main.js': await readFile(join(output, 'crystal/main.js'), 'utf8'),
          },
        }),
      ).toMatchObject({
        status: 'waiting',
        rpcCalls: [
          { sequence: 0, method: 'document.selection', payload: null },
        ],
      });
      expect(guest.resolve(0, true, { nodeIds: [] })).toMatchObject({
        status: 'waiting',
        rpcCalls: [
          {
            sequence: 1,
            method: 'workspace.applyOperations',
            payload: {
              label: 'Build golden fixture',
              operations: expect.arrayContaining([
                expect.objectContaining({
                  kind: 'create',
                  ref: 'crystal-tmp-1',
                  nodeKind: 'frame',
                  config: expect.objectContaining({
                    name: 'Golden frame',
                    width: 320,
                    height: 180,
                  }),
                }),
                expect.objectContaining({
                  kind: 'create',
                  ref: 'crystal-tmp-2',
                  nodeKind: 'text',
                  config: expect.objectContaining({
                    name: 'Golden title',
                    characters: 'Universal plugin',
                    x: 24,
                    y: 24,
                  }),
                }),
                {
                  kind: 'place-node',
                  ref: 'crystal-tmp-2',
                  parent: 'crystal-tmp-1',
                },
                {
                  kind: 'create-variable-set',
                  ref: 'crystal-tmp-3',
                  name: 'Golden variables',
                },
                {
                  kind: 'create-variable',
                  ref: 'crystal-tmp-4',
                  set: 'crystal-tmp-3',
                  name: 'spacing/base',
                  value: { type: 'number', value: 8 },
                },
              ]),
            },
          },
        ],
      });
      expect(guest.resolve(1, true, { warnings: [] })).toMatchObject({
        status: 'completed',
        result: null,
        rpcCalls: [],
      });
    } finally {
      guest.stop();
    }
    expect(
      JSON.parse(await readFile(join(output, 'crystal/manifest.json'), 'utf8')),
    ).toEqual(manifest);
  });
  it('builds Crystal, Figma, and Penpot from one source and one manifest', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-universal-build-'));
    temporaryRoots.push(root);
    const entry = join(root, 'main.ts');
    const output = join(root, 'generated');
    await writeFile(
      entry,
      `
      export async function run(universal) {
        await universal.createRectangle({ name: 'Golden rectangle' });
      }
    `,
    );
    const manifest: PluginManifest = {
      manifestVersion: 1,
      id: 'golden.universal',
      name: 'Golden universal plugin',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: ['document.write'],
    };

    const report = await buildUniversalPlugin({
      sourceEntry: entry,
      outputDirectory: output,
      manifest,
      description: 'Golden compatibility fixture',
      figmaPluginId: '123456789012345678',
      figmaPluginIdStatus: 'registered',
    });

    expect(
      report.targets.map((target) => [target.host, target.status]),
    ).toEqual([
      ['crystal', 'built'],
      ['figma', 'built'],
      ['penpot', 'built'],
    ]);
    expect(
      JSON.parse(await readFile(join(output, 'crystal/manifest.json'), 'utf8')),
    ).toEqual(manifest);
    expect(
      JSON.parse(await readFile(join(output, 'figma/manifest.json'), 'utf8')),
    ).toMatchObject({
      main: 'code.js',
      documentAccess: 'dynamic-page',
    });
    expect(
      JSON.parse(await readFile(join(output, 'penpot/manifest.json'), 'utf8')),
    ).toMatchObject({
      version: 2,
      code: 'plugin.js',
    });
    expect(
      (await readFile(join(output, 'crystal/main.js'), 'utf8')).length,
    ).toBeGreaterThan(50);
    expect(
      (await readFile(join(output, 'figma/code.js'), 'utf8')).length,
    ).toBeGreaterThan(100);
    expect(
      (await readFile(join(output, 'penpot/plugin.js'), 'utf8')).length,
    ).toBeGreaterThan(100);
    expect(
      JSON.parse(
        await readFile(join(output, 'projection-report.json'), 'utf8'),
      ),
    ).toEqual(report);
  });

  it('marks a generated Figma fixture unverified when its identity is only a placeholder', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-universal-build-'));
    temporaryRoots.push(root);
    const entry = join(root, 'main.ts');
    await writeFile(entry, 'export async function run() {}');

    const report = await buildUniversalPlugin({
      sourceEntry: entry,
      outputDirectory: join(root, 'generated'),
      manifest: {
        manifestVersion: 1,
        id: 'golden.universal',
        name: 'Golden universal plugin',
        version: '1.0.0',
        dialect: 'universal',
        main: { path: 'main.js' },
        permissions: [],
      },
      description: 'Golden compatibility fixture',
      figmaPluginId: '__FIGMA_PLUGIN_ID__',
      figmaPluginIdStatus: 'fixture-placeholder',
    });

    expect(
      report.targets.find((target) => target.host === 'figma'),
    ).toMatchObject({
      status: 'built-unverified',
      projection: { status: 'unverified' },
    });
  });

  it('executes the exact generated Crystal artifact through async sandbox RPC', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-universal-build-'));
    temporaryRoots.push(root);
    const entry = join(root, 'main.ts');
    const output = join(root, 'generated');
    await writeFile(
      entry,
      `export async function run(universal) { await universal.createRectangle({ name: 'Sandbox rectangle' }); }`,
    );
    const manifest: PluginManifest = {
      manifestVersion: 1,
      id: 'sandbox.universal',
      name: 'Sandbox universal plugin',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: ['document.write'],
    };
    await buildUniversalPlugin({
      sourceEntry: entry,
      outputDirectory: output,
      manifest,
      description: 'Sandbox integration fixture',
    });

    const wasm = new Uint8Array(
      await readFile(
        new URL(
          '../../../plugin-runtime/src/web/generated/quickjsGuest.wasm',
          import.meta.url,
        ),
      ),
    );
    const loaderPath = fileURLToPath(
      new URL(
        '../../../plugin-runtime/src/web/generated/quickjsGuestLoader.ts',
        import.meta.url,
      ),
    );
    const loader = (await import(loaderPath)) as {
      loadQuickJsGuest(bytes: Uint8Array): Promise<{
        start(program: {
          entryModule: string;
          modules: Record<string, string>;
        }): {
          status: string;
          rpcCalls?: readonly unknown[];
        };
        resolve(
          sequence: number,
          ok: boolean,
          payload: unknown,
        ): { status: string };
      }>;
    };
    const guest = await loader.loadQuickJsGuest(wasm);
    const started = guest.start({
      entryModule: 'main.js',
      modules: {
        'main.js': await readFile(join(output, 'crystal/main.js'), 'utf8'),
      },
    });
    if (started.status === 'error') throw new Error(JSON.stringify(started));
    expect(started).toMatchObject({
      status: 'waiting',
      rpcCalls: [{ sequence: 0, method: 'document.selection' }],
    });
    expect(started.status).toBe('waiting');
    if (started.status !== 'waiting') return;
    expect(guest.resolve(0, true, { nodeIds: [] })).toMatchObject({
      status: 'waiting',
      rpcCalls: [{ sequence: 1, method: 'workspace.applyOperations' }],
    });
    expect(guest.resolve(1, true, { warnings: [] })).toMatchObject({
      status: 'completed',
      result: null,
    });
  });
});
