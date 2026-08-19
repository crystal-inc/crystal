import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { projectHostManifest } from '@glaze/universal-plugin/tooling';
import {
  CANVAS_SYNC_BRIDGE_ORIGIN,
  CANVAS_SYNC_DESCRIPTION,
  canvasSyncFigmaOptions,
  canvasSyncManifest,
} from '../../figma-client/artifact';
import { LOCAL_BRIDGE_PORT } from '../../src/protocol';

function uiSource(): string {
  return readFileSync(fileURLToPath(new URL('../../figma-client/source/ui.html', import.meta.url)), 'utf8');
}

function project(distribution: 'development' | 'public-community') {
  return projectHostManifest('figma', canvasSyncManifest, {
    description: CANVAS_SYNC_DESCRIPTION,
    figma: canvasSyncFigmaOptions(distribution),
  });
}

describe('canvas-sync Figma artifact', () => {
  it('grants the loopback bridge through Figma and NOT through the Glaze sandbox gate', () => {
    const projection = project('development');

    expect(canvasSyncManifest.network).toBeUndefined();
    expect(projection.ok).toBe(true);
    if (!projection.ok) return;
    expect(projection.manifest.networkAccess).toMatchObject({
      allowedDomains: [CANVAS_SYNC_BRIDGE_ORIGIN],
    });
  });

  it('carries the reasoning Figma requires for a local server', () => {
    const projection = project('development');

    expect(projection.ok).toBe(true);
    if (!projection.ok) return;
    const networkAccess = projection.manifest.networkAccess as { reasoning?: string };
    expect(networkAccess.reasoning).toContain('loopback');
  });

  it('points at the same port the client and the bridge agree on', () => {
    expect(CANVAS_SYNC_BRIDGE_ORIGIN).toBe(`ws://127.0.0.1:${LOCAL_BRIDGE_PORT}`);
  });

  it('keeps the release artifact identical in what it may reach', () => {
    const development = project('development');
    const release = project('public-community');

    expect(development.ok && release.ok).toBe(true);
    if (!development.ok || !release.ok) return;
    expect(release.manifest.networkAccess).toEqual(development.manifest.networkAccess);
  });

  it('reports the placeholder identity as unverified rather than runnable', () => {
    const projection = project('public-community');

    expect(projection.report.status).toBe('unverified');
    expect(projection.report.losses.map((loss) => loss.kind)).toContain('ExternalIdentityUnverified');
  });

  it('declares both directions, because both are carried', () => {
    expect(canvasSyncManifest.permissions).toEqual([
      'document.read',
      'document.write',
      'events',
      'ui',
      'network',
      'clientStorage',
    ]);
  });

  it('keeps the iframe dialling the address the manifest granted', () => {
    // `ui.html` is copied verbatim into the artifact, so it cannot import the
    // constant — this is the guard against the two drifting apart, which would
    // leave a plugin dialling an address its own manifest forbids.
    expect(uiSource()).toContain(`ws://127.0.0.1:${LOCAL_BRIDGE_PORT}/`);
  });

  it('tells the person that sync writes as well as reads, before they consent', () => {
    // The consent screen is the whole consent mechanism, so it has to describe
    // what actually happens. A screen promising to change nothing in front of a
    // plugin that writes is worse than no screen.
    const ui = uiSource();

    expect(ui).toContain('applied to it');
    expect(ui).not.toContain('will change nothing');
  });
});
