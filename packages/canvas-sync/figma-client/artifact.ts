/**
 * What the canvas-sync client artifact declares, kept apart from the script that
 * builds it so a test can assert the declaration without running esbuild.
 *
 * The interesting line is the `ws://localhost` grant. It enters through Figma's
 * `allowedDomains`, which governs FIGMA's runtime, and deliberately NOT through
 * `manifest.network.allowedOrigins`, which is the gate Crystal's own plugin
 * sandbox enforces. Two gates, two runtimes: widening the second to satisfy the
 * first would loosen the sandbox boundary for every plugin Crystal runs.
 */

import type { PluginManifest } from '@glaze/plugin-runtime';
import type { FigmaProjectionOptions } from '@glaze/universal-plugin/tooling';
import { LOCAL_BRIDGE_HOST, LOCAL_BRIDGE_PORT } from '../src/protocol';

export const CANVAS_SYNC_BRIDGE_ORIGIN = `ws://${LOCAL_BRIDGE_HOST}:${LOCAL_BRIDGE_PORT}`;

export const CANVAS_SYNC_DESCRIPTION =
  'Keep a Figma page and a Crystal page in sync over a local connection.';

export const canvasSyncManifest: PluginManifest = {
  manifestVersion: 1,
  id: 'crystal.canvas-sync',
  name: 'Crystal canvas sync',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  ui: { path: 'ui.html' },
  // Both directions are carried, so both are declared. The consent screen in
  // `ui.html` says the same thing in words, before anything is read or written.
  permissions: ['document.read', 'document.write', 'events', 'ui', 'network', 'clientStorage'],
};

/**
 * The Figma-assigned plugin id, when the person building has one.
 *
 * Figma mints an id per plugin, and an artifact carrying anything else cannot be
 * imported. Anyone testing locally gets one from `Plugins → Development → New
 * plugin…` in the desktop app and exports it as `FIGMA_PLUGIN_ID`; the build
 * then produces an artifact that imports as-is. Editing the generated manifest
 * by hand does not survive the next build, which is why this is an input.
 *
 * Absent, the placeholder is kept and the projection reports the artifact as
 * `unverified` rather than pretending it is runnable.
 */
function assignedFigmaPluginId(): string | undefined {
  const id = process.env.FIGMA_PLUGIN_ID?.trim();
  return id !== undefined && id.length > 0 ? id : undefined;
}

export function canvasSyncFigmaOptions(
  distribution: FigmaProjectionOptions['distribution'],
): FigmaProjectionOptions {
  const assigned = assignedFigmaPluginId();
  return {
    // TODO: replace with the Figma-assigned id at submission time. Until then
    // the projection reports the artifact as unverified rather than pretending.
    pluginId: assigned ?? '__FIGMA_PLUGIN_ID__',
    pluginIdStatus: assigned === undefined ? 'fixture-placeholder' : 'registered',
    distribution,
    allowedDomains: [CANVAS_SYNC_BRIDGE_ORIGIN],
    // The private plugin API, and only where Figma grants it.
    //
    // `figma.fileKey` is the one thing that tells two of a plugin's files apart
    // — `figma.root.id` is `0:0` in all of them — so it decides two things at
    // once: whether Crystal can offer to reopen the paired file, and whether
    // that file may return to its pairing without a pairing code. Without it
    // both answers are no, which is correct but is also the whole feature.
    //
    // Development only. Figma grants these APIs to plugins running in
    // development and to plugins private to an organization; a public Community
    // artifact that asked would be refused, so it does not ask, and on that
    // build the two answers stay no.
    enablePrivatePluginApi: distribution === 'development',
    networkReasoning:
      'Canvas sync talks to the Crystal desktop application over a loopback WebSocket on this machine. '
      + 'No data leaves the computer, and the connection is refused without a pairing code the user reads '
      + 'out of Crystal.',
  };
}
