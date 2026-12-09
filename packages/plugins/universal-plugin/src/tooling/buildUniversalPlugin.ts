import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { analyzeSource } from '../cli/analyze';
import { buildReports } from '../cli/report';
import {
  projectHostManifest,
  type BuildHost,
  type HostManifestProjectionReport,
} from './manifestProjection';

export interface BuildUniversalPluginInput {
  readonly sourceEntry: string;
  readonly outputDirectory: string;
  readonly manifest: PluginManifest;
  readonly description: string;
  readonly figmaPluginId?: string;
  readonly figmaPluginIdStatus?: 'registered' | 'fixture-placeholder';
  readonly uiEntry?: string;
}

export interface UniversalPluginBuildTarget {
  readonly host: 'crystal' | BuildHost;
  readonly status: 'built' | 'built-unverified' | 'unavailable';
  readonly manifest: string;
  readonly bundle?: string;
  readonly projection?: HostManifestProjectionReport;
}

export interface UniversalPluginBuildReport {
  readonly reportVersion: 1;
  readonly plugin: { readonly id: string; readonly version: string };
  readonly targets: readonly UniversalPluginBuildTarget[];
  readonly capabilityReports: ReturnType<typeof buildReports>;
  readonly unknownApiCalls: readonly string[];
}

const universalModule = fileURLToPath(
  new URL('../frontends/universal/universal.ts', import.meta.url),
);
const crystalRpcBackendModule = fileURLToPath(
  new URL('../backends/crystal/rpc.ts', import.meta.url),
);
const figmaBackendModule = fileURLToPath(
  new URL('../backends/figma/index.ts', import.meta.url),
);
const penpotBackendModule = fileURLToPath(
  new URL('../backends/penpot/index.ts', import.meta.url),
);

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function crystalBundle(
  sourceEntry: string,
  outfile: string,
): Promise<void> {
  await build({
    stdin: {
      contents: `
        import { rpc } from '@crystal/plugin';
        import { run } from ${JSON.stringify(sourceEntry)};
        import { createUniversal } from ${JSON.stringify(universalModule)};
        import { createCrystalRpcBackend } from ${JSON.stringify(crystalRpcBackendModule)};

        const universal = createUniversal(createCrystalRpcBackend(rpc));
        const pluginResult = await run(universal);
        export default pluginResult === undefined ? null : pluginResult;
      `,
      resolveDir: dirname(sourceEntry),
      sourcefile: 'crystal-entry.ts',
      loader: 'ts',
    },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['@crystal/plugin'],
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'silent',
  });
}

async function hostBundle(
  host: BuildHost,
  sourceEntry: string,
  outfile: string,
  pluginId: string,
): Promise<void> {
  const backend = host === 'figma' ? figmaBackendModule : penpotBackendModule;
  const globalName = host === 'figma' ? 'figma' : 'penpot';
  const backendFactory =
    host === 'figma' ? 'createFigmaBackend' : 'createPenpotBackend';
  const pluginIdArgument =
    host === 'penpot' ? `, ${JSON.stringify(pluginId)}` : '';
  await build({
    stdin: {
      contents: `
        import { run } from ${JSON.stringify(sourceEntry)};
        import { createUniversal } from ${JSON.stringify(universalModule)};
        import { ${backendFactory} } from ${JSON.stringify(backend)};
        const universal = createUniversal(
          ${backendFactory}(globalThis.${globalName}${pluginIdArgument}),
          { onDegrade: (warning) => console.warn(JSON.stringify({ type: 'uplug-degrade', warning })) },
        );
        void run(universal).catch((error) => {
          console.error(JSON.stringify({
            type: 'uplug-runtime-error',
            message: error instanceof Error ? error.message : String(error),
          }));
        });
      `,
      resolveDir: dirname(sourceEntry),
      sourcefile: `${host}-entry.ts`,
      loader: 'ts',
    },
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'silent',
  });
}

export async function buildUniversalPlugin(
  input: BuildUniversalPluginInput,
): Promise<UniversalPluginBuildReport> {
  const source = await readFile(input.sourceEntry, 'utf8');
  const analysis = analyzeSource(source);
  const parent = dirname(input.outputDirectory);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.uplug-build-'));
  const targets: UniversalPluginBuildTarget[] = [];

  try {
    const crystalDirectory = join(staging, 'crystal');
    await mkdir(crystalDirectory, { recursive: true });
    await crystalBundle(input.sourceEntry, join(crystalDirectory, 'main.js'));
    await writeFile(
      join(crystalDirectory, 'manifest.json'),
      json(input.manifest),
    );
    if (input.uiEntry)
      await copyFile(input.uiEntry, join(crystalDirectory, 'ui.html'));
    targets.push({
      host: 'crystal',
      status: 'built',
      manifest: 'crystal/manifest.json',
      bundle: 'crystal/main.js',
    });

    for (const host of ['figma', 'penpot'] as const) {
      const projection = projectHostManifest(host, input.manifest, {
        description: input.description,
        figmaPluginId: input.figmaPluginId,
        figmaPluginIdStatus: input.figmaPluginIdStatus,
      });
      if (!projection.ok) {
        targets.push({
          host,
          status: 'unavailable',
          manifest: `${host}/manifest.json`,
          projection: projection.report,
        });
        continue;
      }
      const hostDirectory = join(staging, host);
      await mkdir(hostDirectory, { recursive: true });
      const bundleName = host === 'figma' ? 'code.js' : 'plugin.js';
      await hostBundle(
        host,
        input.sourceEntry,
        join(hostDirectory, bundleName),
        input.manifest.id,
      );
      await writeFile(
        join(hostDirectory, 'manifest.json'),
        json(projection.manifest),
      );
      if (host === 'figma' && input.uiEntry)
        await copyFile(input.uiEntry, join(hostDirectory, 'ui.html'));
      targets.push({
        host,
        status:
          projection.report.status === 'unverified'
            ? 'built-unverified'
            : 'built',
        manifest: `${host}/manifest.json`,
        bundle: `${host}/${bundleName}`,
        projection: projection.report,
      });
    }

    const report: UniversalPluginBuildReport = {
      reportVersion: 1,
      plugin: { id: input.manifest.id, version: input.manifest.version },
      targets,
      capabilityReports: buildReports(analysis.methods),
      unknownApiCalls: [...analysis.unknown].sort(),
    };
    await writeFile(join(staging, 'projection-report.json'), json(report));
    await rm(input.outputDirectory, { recursive: true, force: true });
    await rename(staging, input.outputDirectory);
    return report;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
