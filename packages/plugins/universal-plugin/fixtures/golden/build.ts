import { fileURLToPath } from 'node:url';
import type { PluginManifest } from '@glaze/plugin-runtime';
import { buildUniversalPlugin } from '@glaze/universal-plugin/tooling';

const manifest: PluginManifest = {
  manifestVersion: 1,
  id: 'golden.universal',
  name: 'Golden universal plugin',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: ['document.write', 'variables.write'],
};

await buildUniversalPlugin({
  sourceEntry: fileURLToPath(new URL('./source/main.ts', import.meta.url)),
  outputDirectory: fileURLToPath(new URL('./generated', import.meta.url)),
  manifest,
  description: 'Glaze universal plugin compatibility fixture.',
  figmaPluginId: '__FIGMA_PLUGIN_ID__',
  figmaPluginIdStatus: 'fixture-placeholder',
});
