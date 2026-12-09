import { describe, expect, it } from 'vitest';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { projectHostManifest } from '@crystal/universal-plugin/tooling';

const manifest = (overrides: Partial<PluginManifest> = {}): PluginManifest => ({
  manifestVersion: 1,
  id: 'golden.universal',
  name: 'Golden universal plugin',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: [
    'document.read',
    'document.write',
    'tokens.write',
    'clientStorage',
  ],
  ...overrides,
});

describe('projectHostManifest', () => {
  it('projects one canonical manifest to the current Figma shape', () => {
    expect(
      projectHostManifest('figma', manifest(), {
        description: 'Golden compatibility fixture',
        figmaPluginId: '123456789012345678',
        figmaPluginIdStatus: 'registered',
      }),
    ).toEqual({
      ok: true,
      manifest: {
        name: 'Golden universal plugin',
        id: '123456789012345678',
        api: '1.0.0',
        editorType: ['figma'],
        documentAccess: 'dynamic-page',
        main: 'code.js',
        networkAccess: { allowedDomains: ['none'] },
      },
      report: {
        host: 'figma',
        status: 'mapped',
        permissionProjection: [
          { permission: 'clientStorage', status: 'host-implicit' },
          { permission: 'document.read', status: 'host-implicit' },
          { permission: 'document.write', status: 'host-implicit' },
          { permission: 'tokens.write', status: 'host-implicit' },
        ],
        losses: [],
      },
    });
  });

  it('marks a build-only Figma identity as unverified instead of claiming a runnable host registration', () => {
    expect(
      projectHostManifest('figma', manifest(), {
        description: 'Golden compatibility fixture',
        figmaPluginId: '__FIGMA_PLUGIN_ID__',
        figmaPluginIdStatus: 'fixture-placeholder',
      }),
    ).toMatchObject({
      ok: true,
      manifest: { id: '__FIGMA_PLUGIN_ID__' },
      report: {
        host: 'figma',
        status: 'unverified',
        losses: [{ kind: 'ExternalIdentityUnverified', field: 'id' }],
      },
    });
  });

  it('projects and de-duplicates Penpot permissions', () => {
    expect(
      projectHostManifest('penpot', manifest(), {
        description: 'Golden compatibility fixture',
      }),
    ).toEqual({
      ok: true,
      manifest: {
        name: 'Golden universal plugin',
        description: 'Golden compatibility fixture',
        version: 2,
        code: 'plugin.js',
        permissions: [
          'allow:localstorage',
          'content:read',
          'content:write',
          'library:write',
        ],
      },
      report: {
        host: 'penpot',
        status: 'mapped',
        permissionProjection: [
          {
            permission: 'clientStorage',
            status: 'mapped',
            values: ['allow:localstorage'],
          },
          {
            permission: 'document.read',
            status: 'mapped',
            values: ['content:read'],
          },
          {
            permission: 'document.write',
            status: 'mapped',
            values: ['content:write'],
          },
          {
            permission: 'tokens.write',
            status: 'mapped',
            values: ['library:write'],
          },
        ],
        losses: [],
      },
    });
  });

  it('blocks a Penpot projection that cannot enforce exact network origins', () => {
    expect(
      projectHostManifest(
        'penpot',
        manifest({
          permissions: ['network'],
          network: { allowedOrigins: ['https://api.example.com'] },
        }),
        { description: 'Network fixture' },
      ),
    ).toEqual({
      ok: false,
      report: {
        host: 'penpot',
        status: 'unavailable',
        permissionProjection: [
          { permission: 'network', status: 'unavailable' },
        ],
        losses: [
          {
            kind: 'ExactNetworkPolicyUnavailable',
            field: 'network.allowedOrigins',
            detail:
              'Penpot manifest v2 cannot enforce Crystal exact-origin grants.',
          },
        ],
      },
    });
  });
});
