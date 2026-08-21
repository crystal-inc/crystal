import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { PluginManifest } from '@crystal/plugin-runtime';
import {
  buildUniversalPlugin,
  type FigmaDistributionProfile,
} from '@crystal/universal-plugin/tooling';

const manifest: PluginManifest = {
  manifestVersion: 1,
  id: 'golden.universal',
  name: 'Golden universal plugin',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: ['document.write', 'variables.write'],
};

const distributions: readonly FigmaDistributionProfile[] = [
  'development',
  'public-community',
];

export async function buildGoldenFixture(
  outputRoot = fileURLToPath(new URL('./generated', import.meta.url)),
): Promise<void> {
  // One source, one canonical manifest, one artifact per distribution profile.
  for (const distribution of distributions) {
    await buildUniversalPlugin({
      sourceEntry: fileURLToPath(new URL('./source/main.ts', import.meta.url)),
      outputDirectory: join(outputRoot, distribution),
      manifest,
      description: 'Crystal universal plugin compatibility fixture.',
      figma: {
        pluginId: '__FIGMA_PLUGIN_ID__',
        pluginIdStatus: 'fixture-placeholder',
        distribution,
        // The canonical manifest grants no origins, so the release artifact blocks
        // all network access while the development one still reaches a local server.
        devAllowedDomains: ['http://localhost:3000'],
      },
    });
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await buildGoldenFixture();
}
