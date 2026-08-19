/**
 * Build the Figma artifact for the canvas-sync client.
 *
 * One source, one canonical manifest, one artifact per distribution profile —
 * the same pipeline every universal plugin uses. What it declares lives in
 * `artifact.ts`, next to the reasoning for the one unusual grant.
 */

import { fileURLToPath } from 'node:url';
import { buildUniversalPlugin, type FigmaDistributionProfile } from '@glaze/universal-plugin/tooling';
import { CANVAS_SYNC_DESCRIPTION, canvasSyncFigmaOptions, canvasSyncManifest } from './artifact';

const distributions: readonly FigmaDistributionProfile[] = ['development', 'public-community'];

for (const distribution of distributions) {
  await buildUniversalPlugin({
    sourceEntry: fileURLToPath(new URL('./source/main.ts', import.meta.url)),
    uiEntry: fileURLToPath(new URL('./source/ui.html', import.meta.url)),
    outputDirectory: fileURLToPath(new URL(`../generated/${distribution}`, import.meta.url)),
    manifest: canvasSyncManifest,
    description: CANVAS_SYNC_DESCRIPTION,
    figma: canvasSyncFigmaOptions(distribution),
  });
}
