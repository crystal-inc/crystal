import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { analyzeSource } from '../cli/analyze';
import { buildReports } from '../cli/report';
import {
  projectHostManifest,
  type BuildHost,
  type FigmaProjectionOptions,
  type HostManifestProjectionReport,
} from './manifestProjection';

export interface BuildUniversalPluginInput {
  readonly sourceEntry: string;
  readonly outputDirectory: string;
  readonly manifest: PluginManifest;
  readonly description: string;
  /** Omit to build without a Figma target; the projection then reports Figma as unavailable. */
  readonly figma?: FigmaProjectionOptions;
  readonly uiEntry?: string;
  /**
   * Compile-time constants, folded into every bundle this build emits.
   *
   * Keys are bare identifiers and values are JavaScript expressions, exactly as
   * esbuild takes them — `{ __PROFILE__: '"release"' }`, not `'release'`.
   *
   * It exists because a plugin's SOURCE sometimes has to know something only the
   * build knows, and the two distribution profiles are the case that forced it: a
   * Figma capability is granted by a manifest key, so an artifact built without
   * that key must not reach for the capability at all. Nothing else can tell it —
   * a plugin cannot read its own manifest at runtime, and probing the host means
   * touching the very property in question.
   *
   * Deliberately a generic map rather than a distribution flag: this package
   * builds every plugin, and encoding one plugin's policy here would be the
   * second opinion the capability registry exists to prevent. The caller names
   * the constant and decides its value; the build only carries it.
   *
   * Folded, not injected — after esbuild substitutes the literal, the branch it
   * gates is dead code and is dropped. An artifact built without the grant does
   * not carry the read at all, which is a stronger claim than not executing it.
   */
  readonly define?: Readonly<Record<string, string>>;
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

const universalModule = fileURLToPath(new URL('../frontends/universal/universal.ts', import.meta.url));
const crystalRpcBackendModule = fileURLToPath(new URL('../backends/crystal/rpc.ts', import.meta.url));
const figmaBackendModule = fileURLToPath(new URL('../backends/figma/index.ts', import.meta.url));
const penpotBackendModule = fileURLToPath(new URL('../backends/penpot/index.ts', import.meta.url));

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function crystalBundle(
  sourceEntry: string,
  outfile: string,
  define: Readonly<Record<string, string>>,
): Promise<void> {
  await build({
    define: { ...define },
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

/**
 * The host global is named BARE — `figma`, never `globalThis.figma`.
 *
 * A plugin sandbox is not a browser and not Node: Figma's is a minimal
 * JavaScript environment with no `globalThis` (nor `window`, `self` or
 * `global`). Built-ins and the host object itself are reachable only as bare
 * identifiers, so reaching through a global object throws
 * `ReferenceError: globalThis is not defined` before the backend is built. A
 * bare name is also the better failure when a host really is absent: a
 * ReferenceError naming it, rather than `undefined` handed to a backend factory.
 */
async function hostBundle(
  host: BuildHost,
  sourceEntry: string,
  outfile: string,
  pluginId: string,
  define: Readonly<Record<string, string>>,
): Promise<void> {
  const backend = host === 'figma' ? figmaBackendModule : penpotBackendModule;
  const globalName = host === 'figma' ? 'figma' : 'penpot';
  const backendFactory = host === 'figma' ? 'createFigmaBackend' : 'createPenpotBackend';
  const pluginIdArgument = host === 'penpot' ? `, ${JSON.stringify(pluginId)}` : '';
  await build({
    define: { ...define },
    stdin: {
      contents: `
        import { run } from ${JSON.stringify(sourceEntry)};
        import { createUniversal } from ${JSON.stringify(universalModule)};
        import { ${backendFactory} } from ${JSON.stringify(backend)};
        const universal = createUniversal(
          ${backendFactory}(${globalName}${pluginIdArgument}),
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

export async function buildUniversalPlugin(input: BuildUniversalPluginInput): Promise<UniversalPluginBuildReport> {
  const source = await readFile(input.sourceEntry, 'utf8');
  const analysis = analyzeSource(source);
  const parent = dirname(input.outputDirectory);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.uplug-build-'));
  const targets: UniversalPluginBuildTarget[] = [];
  const define = input.define ?? {};

  try {
    const crystalDirectory = join(staging, 'crystal');
    await mkdir(crystalDirectory, { recursive: true });
    await crystalBundle(input.sourceEntry, join(crystalDirectory, 'main.js'), define);
    await writeFile(join(crystalDirectory, 'manifest.json'), json(input.manifest));
    if (input.uiEntry) await copyFile(input.uiEntry, join(crystalDirectory, 'ui.html'));
    targets.push({ host: 'crystal', status: 'built', manifest: 'crystal/manifest.json', bundle: 'crystal/main.js' });

    for (const host of ['figma', 'penpot'] as const) {
      const projection = projectHostManifest(host, input.manifest, {
        description: input.description,
        figma: input.figma,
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
      await hostBundle(host, input.sourceEntry, join(hostDirectory, bundleName), input.manifest.id, define);
      await writeFile(join(hostDirectory, 'manifest.json'), json(projection.manifest));
      if (host === 'figma' && input.uiEntry) await copyFile(input.uiEntry, join(hostDirectory, 'ui.html'));
      targets.push({
        host,
        status: projection.report.status === 'unverified' ? 'built-unverified' : 'built',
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
