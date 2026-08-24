import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { buildUniversalPlugin, type UniversalPluginBuildReport } from '../../src/tooling/buildUniversalPlugin';
import type { FigmaDistributionProfile } from '../../src/tooling/manifestProjection';
import { buildGoldenFixture } from '../../fixtures/golden/build';

const temporaryRoots: string[] = [];

async function relativeFiles(directory: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(directory, prefix), { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const relative = join(prefix, entry.name);
      return entry.isDirectory() ? relativeFiles(directory, relative) : [relative];
    }),
  );
  return files.flat().sort();
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('buildUniversalPlugin', () => {
  it(
    'keeps every committed golden fixture byte-identical to a fresh build',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'crystal-universal-golden-'));
      temporaryRoots.push(root);
      const fresh = join(root, 'generated');
      const committed = join(process.cwd(), 'fixtures/golden/generated');

      await buildGoldenFixture(fresh);

      const committedFiles = await relativeFiles(committed);
      expect(committedFiles).toHaveLength(14);
      expect(await relativeFiles(fresh)).toEqual(committedFiles);
      for (const path of committedFiles) {
        expect(await readFile(join(fresh, path))).toEqual(
          await readFile(join(committed, path)),
        );
      }
    },
    15_000,
  );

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
      figma: { pluginId: '123456789012345678', pluginIdStatus: 'registered', distribution: 'development' },
    });

    expect(report.targets.map((target) => [target.host, target.status])).toEqual([
      ['crystal', 'built'],
      ['figma', 'built'],
      ['penpot', 'built'],
    ]);
    expect(JSON.parse(await readFile(join(output, 'crystal/manifest.json'), 'utf8'))).toEqual(manifest);
    expect(JSON.parse(await readFile(join(output, 'figma/manifest.json'), 'utf8'))).toMatchObject({
      main: 'code.js',
      documentAccess: 'dynamic-page',
    });
    expect(JSON.parse(await readFile(join(output, 'penpot/manifest.json'), 'utf8'))).toMatchObject({
      version: 2,
      code: 'plugin.js',
    });
    expect((await readFile(join(output, 'crystal/main.js'), 'utf8')).length).toBeGreaterThan(50);
    expect((await readFile(join(output, 'figma/code.js'), 'utf8')).length).toBeGreaterThan(100);
    expect((await readFile(join(output, 'penpot/plugin.js'), 'utf8')).length).toBeGreaterThan(100);
    expect(JSON.parse(await readFile(join(output, 'projection-report.json'), 'utf8'))).toEqual(report);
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
      figma: {
        pluginId: '__FIGMA_PLUGIN_ID__',
        pluginIdStatus: 'fixture-placeholder',
        distribution: 'development',
      },
    });

    expect(report.targets.find((target) => target.host === 'figma')).toMatchObject({
      status: 'built-unverified',
      projection: { status: 'unverified', distribution: 'development' },
    });
  });

  it('builds one source into a development and a public Community Figma artifact', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-universal-build-'));
    temporaryRoots.push(root);
    const entry = join(root, 'main.ts');
    await writeFile(entry, 'export async function run() {}');
    const manifest: PluginManifest = {
      manifestVersion: 1,
      id: 'profiles.universal',
      name: 'Profiles universal plugin',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: [],
    };
    const buildProfile = (distribution: FigmaDistributionProfile): Promise<UniversalPluginBuildReport> =>
      buildUniversalPlugin({
        sourceEntry: entry,
        outputDirectory: join(root, distribution),
        manifest,
        description: 'Distribution profile fixture',
        figma: {
          pluginId: '123456789012345678',
          pluginIdStatus: 'registered',
          distribution,
          // The canonical policy can express neither of these, which is the point.
          allowedDomains: ['ws://127.0.0.1:8787'],
          devAllowedDomains: ['ws://localhost:8787'],
          networkReasoning: 'Crystal syncs the paired page over a local bridge.',
        },
      });

    const development = await buildProfile('development');
    const community = await buildProfile('public-community');

    expect(development.targets.find((target) => target.host === 'figma')).toMatchObject({
      status: 'built',
      projection: { distribution: 'development', losses: [] },
    });
    expect(JSON.parse(await readFile(join(root, 'development/figma/manifest.json'), 'utf8'))).toMatchObject({
      networkAccess: {
        allowedDomains: ['ws://127.0.0.1:8787'],
        reasoning: 'Crystal syncs the paired page over a local bridge.',
        devAllowedDomains: ['ws://localhost:8787'],
      },
    });

    expect(community.targets.find((target) => target.host === 'figma')).toMatchObject({
      status: 'built',
      projection: {
        distribution: 'public-community',
        losses: [{ kind: 'DevelopmentNetworkExcluded' }],
      },
    });
    // The released artifact keeps the bridge it needs and its reasoning, and drops only the dev-only origin.
    const releasedNetworkAccess = JSON.parse(
      await readFile(join(root, 'public-community/figma/manifest.json'), 'utf8'),
    ).networkAccess;
    expect(releasedNetworkAccess).toMatchObject({
      allowedDomains: ['ws://127.0.0.1:8787'],
      reasoning: 'Crystal syncs the paired page over a local bridge.',
    });
    expect(releasedNetworkAccess).not.toHaveProperty('devAllowedDomains');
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
      await readFile(new URL('../../../plugin-runtime/src/web/generated/quickjsGuest.wasm', import.meta.url)),
    );
    const loaderPath = '../../../plugin-runtime/src/web/generated/quickjsGuestLoader';
    const loader = (await import(loaderPath)) as {
      loadQuickJsGuest(bytes: Uint8Array): Promise<{
        start(program: { entryModule: string; modules: Record<string, string> }): {
          status: string;
          rpcCalls?: readonly unknown[];
        };
        resolve(sequence: number, ok: boolean, payload: unknown): { status: string };
      }>;
    };
    const guest = await loader.loadQuickJsGuest(wasm);
    const started = guest.start({
      entryModule: 'main.js',
      modules: { 'main.js': await readFile(join(output, 'crystal/main.js'), 'utf8') },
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
    expect(guest.resolve(1, true, { warnings: [] })).toMatchObject({ status: 'completed', result: null });
  });
});
