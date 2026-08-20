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

import type { PluginManifest } from '@crystal/plugin-runtime';
import type { FigmaProjectionOptions } from '@crystal/universal-plugin/tooling';
import { LOCAL_BRIDGE_HOST, LOCAL_BRIDGE_PORT } from '../src/protocol';

export const CANVAS_SYNC_BRIDGE_ORIGIN = `ws://${LOCAL_BRIDGE_HOST}:${LOCAL_BRIDGE_PORT}`;

/**
 * What the artifact says it does.
 *
 * FILES, not pages. A pairing binds the whole file on both sides, and the pages
 * themselves are carried content — made, removed, renamed and reordered like
 * anything else the two documents hold. The earlier wording described a feature
 * that has not existed since pages started crossing.
 *
 * It is also the seed of the Community listing, which is why it names the
 * separate application. "An accurate description… so that users will not be
 * surprised by any hidden functionality" is a stated review criterion, and a
 * plugin that cannot do anything at all without a desktop application the
 * reader has never heard of is exactly the surprise that criterion is about.
 *
 * Not consumed by the Figma manifest — those carry no description field — so
 * today it feeds the Penpot projection and the listing text. That is a reason
 * to keep it true rather than a reason to leave it wrong.
 */
export const CANVAS_SYNC_DESCRIPTION =
  'Keep a Figma file and a Crystal document in sync over a connection that never leaves your computer. '
  + 'Requires the Crystal desktop application, running on the same machine.';

export const canvasSyncManifest: PluginManifest = {
  manifestVersion: 1,
  id: 'crystal.canvas-sync',
  name: 'Crystal',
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

/**
 * Whether THIS profile's artifact is granted Figma's private plugin API.
 *
 * One function because two things turn on it and they must never disagree: the
 * manifest key that asks Figma for the grant, and the compile-time constant that
 * tells the client's source whether it may reach for what the grant provides.
 * Written twice, the pair would eventually be a build whose manifest does not
 * ask and whose code reads anyway — which is precisely the failure this exists to
 * remove, arrived at by a different road.
 */
export function grantsPrivatePluginApi(distribution: FigmaProjectionOptions['distribution']): boolean {
  return distribution === 'development';
}

/**
 * The bare identifier the client's source reads for the answer above.
 *
 * A compile-time constant rather than anything the plugin could ask at runtime:
 * a Figma plugin cannot read its own manifest, and the only runtime probe
 * available is touching the property whose safety is the question.
 *
 * Spelled as a LITERAL in `source/main.ts`, because that is what esbuild
 * substitutes — so this constant cannot be imported there, and the two spellings
 * are a matched pair rather than one fact. A mismatch is silent in the worst
 * direction: the substitution simply would not happen, the guard would read
 * `undefined`, and the development build would quietly lose its file links
 * without anything failing. `artifact.test.ts` is what stops that.
 */
export const PRIVATE_PLUGIN_API_FLAG = '__CANVAS_SYNC_PRIVATE_PLUGIN_API__';

/**
 * What the build folds into the bundle, for one distribution profile.
 *
 * esbuild's shape: a JavaScript expression as a string, so the guard in the
 * client becomes a literal and the branch it gates is dropped as dead code. An
 * artifact without the grant therefore does not CONTAIN the read, which is a
 * stronger claim than not performing it.
 */
export function canvasSyncFigmaDefines(
  distribution: FigmaProjectionOptions['distribution'],
): Readonly<Record<string, string>> {
  return { [PRIVATE_PLUGIN_API_FLAG]: JSON.stringify(grantsPrivatePluginApi(distribution)) };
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
    // Development only — and the reason is narrower than this used to claim.
    //
    // What Figma DOCUMENTS is the grant: these APIs are available to a plugin
    // running in development and to one private to an organization. What no
    // Figma documentation says anywhere is what happens when a public Community
    // submission asks for them. This comment used to state a rejection there as
    // though it were a rule; the only sources for it are community forum posts.
    // It is a belief, and it is written down here as one.
    //
    // Nothing depends on which way that turns out, which is the point of saying
    // so plainly. Community is the distribution this ships as, so the build has
    // to be correct when the answer is no — and it is: both answers being no is
    // a supported state, not a broken one. Given that, asking for an API we
    // have no documented claim to would put a reviewer's discretion in the path
    // of a capability the release build does not use.
    enablePrivatePluginApi: grantsPrivatePluginApi(distribution),
    networkReasoning:
      'Canvas sync talks to the Crystal desktop application over a loopback WebSocket on this machine. '
      + 'No data leaves the computer, and the connection is refused without a pairing code the user reads '
      + 'out of Crystal.',
  };
}
