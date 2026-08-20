import { fileURLToPath } from 'node:url';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { buildUniversalPlugin, type FigmaDistributionProfile } from '@crystal/universal-plugin/tooling';

const manifest: PluginManifest = {
  manifestVersion: 1,
  id: 'golden.universal',
  name: 'Golden universal plugin',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: ['document.write', 'variables.write'],
};

const distributions: readonly FigmaDistributionProfile[] = ['development', 'public-community'];

// One source, one canonical manifest, one artifact per distribution profile.
for (const distribution of distributions) {
  await buildUniversalPlugin({
    sourceEntry: fileURLToPath(new URL('./source/main.ts', import.meta.url)),
    outputDirectory: fileURLToPath(new URL(`./generated/${distribution}`, import.meta.url)),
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
