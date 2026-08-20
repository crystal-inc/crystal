import { describe, expect, it } from 'vitest';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { projectHostManifest, type FigmaProjectionOptions } from '../../src/tooling/manifestProjection';

const manifest = (overrides: Partial<PluginManifest> = {}): PluginManifest => ({
  manifestVersion: 1,
  id: 'golden.universal',
  name: 'Golden universal plugin',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: ['document.read', 'document.write', 'variables.write', 'clientStorage'],
  ...overrides,
});

const figma = (overrides: Partial<FigmaProjectionOptions> = {}): FigmaProjectionOptions => ({
  pluginId: '123456789012345678',
  pluginIdStatus: 'registered',
  distribution: 'development',
  ...overrides,
});

const localManifest = manifest({
  permissions: ['network'],
  network: { allowedOrigins: ['https://localhost:3000'] },
});

describe('projectHostManifest', () => {
  it('projects one canonical manifest to the current Figma shape', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma(),
    })).toEqual({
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
        distribution: 'development',
        permissionProjection: [
          { permission: 'clientStorage', status: 'host-implicit' },
          { permission: 'document.read', status: 'host-implicit' },
          { permission: 'document.write', status: 'host-implicit' },
          { permission: 'variables.write', status: 'host-implicit' },
        ],
        losses: [],
      },
    });
  });

  it('marks a build-only Figma identity as unverified instead of claiming a runnable host registration', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma({ pluginId: '__FIGMA_PLUGIN_ID__', pluginIdStatus: 'fixture-placeholder' }),
    })).toMatchObject({
      ok: true,
      manifest: { id: '__FIGMA_PLUGIN_ID__' },
      report: {
        host: 'figma',
        status: 'unverified',
        losses: [{ kind: 'ExternalIdentityUnverified', field: 'id' }],
      },
    });
  });

  it('keeps a placeholder identity unverified in the public Community profile', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma({
        pluginId: '__FIGMA_PLUGIN_ID__',
        pluginIdStatus: 'fixture-placeholder',
        distribution: 'public-community',
      }),
    })).toMatchObject({
      ok: true,
      report: {
        status: 'unverified',
        distribution: 'public-community',
        losses: [{ kind: 'ExternalIdentityUnverified', field: 'id' }],
      },
    });
  });

  it('reports a missing Figma identity as unavailable', () => {
    expect(projectHostManifest('figma', manifest(), { description: 'No identity' })).toEqual({
      ok: false,
      report: {
        host: 'figma',
        status: 'unavailable',
        permissionProjection: [
          { permission: 'clientStorage', status: 'host-implicit' },
          { permission: 'document.read', status: 'host-implicit' },
          { permission: 'document.write', status: 'host-implicit' },
          { permission: 'variables.write', status: 'host-implicit' },
        ],
        losses: [{
          kind: 'FigmaTargetUnconfigured',
          field: 'figma',
          detail:
            'Projecting a Figma manifest needs the Figma-assigned plugin id, its status, and a distribution '
            + 'profile. None was supplied, so there is nothing to project.',
        }],
      },
    });
  });

  it('keeps the no-network default when the canonical manifest grants no origins', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma(),
    })).toMatchObject({
      ok: true,
      manifest: { networkAccess: { allowedDomains: ['none'] } },
      report: { status: 'mapped', losses: [] },
    });
  });

  it('leaves a reasoning out of a manifest that grants no domains, and says it did', () => {
    const projection = projectHostManifest('figma', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma({ networkReasoning: 'Nothing to justify.' }),
    });
    expect(projection).toMatchObject({
      ok: true,
      manifest: { networkAccess: { allowedDomains: ['none'] } },
      report: { losses: [{ kind: 'NetworkReasoningUnused', field: 'networkAccess.reasoning' }] },
    });
    expect(projection.ok && projection.manifest.networkAccess).not.toHaveProperty('reasoning');
  });

  it('emits a reasoning for granted domains that do not require one', () => {
    expect(projectHostManifest('figma', manifest({
      permissions: ['network'],
      network: { allowedOrigins: ['https://api.example.com'] },
    }), {
      description: 'Network fixture',
      figma: figma({ networkReasoning: 'Crystal reads its own sync service.' }),
    })).toMatchObject({
      ok: true,
      manifest: {
        networkAccess: {
          allowedDomains: ['https://api.example.com'],
          reasoning: 'Crystal reads its own sync service.',
        },
      },
      report: { losses: [] },
    });
  });

  it('projects granted origins as allowed domains without inventing a reasoning', () => {
    expect(projectHostManifest('figma', manifest({
      permissions: ['network'],
      network: { allowedOrigins: ['https://api.example.com'] },
    }), { description: 'Network fixture', figma: figma() })).toMatchObject({
      ok: true,
      manifest: { networkAccess: { allowedDomains: ['https://api.example.com'] } },
      report: {
        permissionProjection: [{ permission: 'network', status: 'mapped', values: ['https://api.example.com'] }],
      },
    });
  });

  it('emits the caller-supplied reasoning when the allowed domains name a development server', () => {
    expect(projectHostManifest('figma', localManifest, {
      description: 'Network fixture',
      figma: figma({ networkReasoning: 'Crystal syncs the paired page over a local bridge.' }),
    })).toMatchObject({
      ok: true,
      manifest: {
        networkAccess: {
          allowedDomains: ['https://localhost:3000'],
          reasoning: 'Crystal syncs the paired page over a local bridge.',
        },
      },
    });
  });

  it('refuses to project a development-server manifest without a caller-supplied reasoning', () => {
    expect(projectHostManifest('figma', localManifest, {
      description: 'Network fixture',
      figma: figma(),
    })).toEqual({
      ok: false,
      report: {
        host: 'figma',
        status: 'unavailable',
        distribution: 'development',
        permissionProjection: [{ permission: 'network', status: 'mapped', values: ['https://localhost:3000'] }],
        losses: [{
          kind: 'NetworkReasoningMissing',
          field: 'networkAccess.reasoning',
          detail:
            'Figma requires networkAccess.reasoning when allowedDomains name "*" or a local or development server, '
            + 'and the projection will not invent one.',
        }],
      },
    });
  });

  it('reports an unverified identity alongside a refusal instead of hiding it', () => {
    expect(projectHostManifest('figma', localManifest, {
      description: 'Network fixture',
      figma: figma({ pluginId: '__FIGMA_PLUGIN_ID__', pluginIdStatus: 'fixture-placeholder' }),
    })).toMatchObject({
      ok: false,
      report: {
        status: 'unavailable',
        losses: [{ kind: 'ExternalIdentityUnverified' }, { kind: 'NetworkReasoningMissing' }],
      },
    });
  });

  it('carries a caller-supplied loopback pattern the canonical origin policy cannot express', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Bridge fixture',
      figma: figma({
        distribution: 'public-community',
        allowedDomains: ['ws://127.0.0.1:8787'],
        networkReasoning: 'Crystal syncs the paired page over a local bridge.',
      }),
    })).toMatchObject({
      ok: true,
      manifest: {
        networkAccess: {
          allowedDomains: ['ws://127.0.0.1:8787'],
          reasoning: 'Crystal syncs the paired page over a local bridge.',
        },
      },
      report: { status: 'mapped', distribution: 'public-community', losses: [] },
    });
  });

  it('refuses a released loopback pattern that arrives without a reasoning', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Bridge fixture',
      figma: figma({ distribution: 'public-community', allowedDomains: ['ws://127.0.0.1:8787'] }),
    })).toMatchObject({
      ok: false,
      report: {
        status: 'unavailable',
        losses: [{ kind: 'NetworkReasoningMissing' }],
      },
    });
  });

  it('unions caller-supplied domains with the canonical origins, without repeating one', () => {
    expect(projectHostManifest('figma', manifest({
      permissions: ['network'],
      network: { allowedOrigins: ['https://api.example.com'] },
    }), {
      description: 'Bridge fixture',
      figma: figma({ allowedDomains: ['https://api.example.com', 'wss://sync.example.com'] }),
    })).toMatchObject({
      ok: true,
      manifest: {
        networkAccess: { allowedDomains: ['https://api.example.com', 'wss://sync.example.com'] },
      },
    });
  });

  it('keeps the no-network default when neither source grants a domain', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Bridge fixture',
      figma: figma({ allowedDomains: [] }),
    })).toMatchObject({
      ok: true,
      manifest: { networkAccess: { allowedDomains: ['none'] } },
    });
  });

  it('reports every loss it found rather than only the one it refused on', () => {
    expect(projectHostManifest('figma', localManifest, {
      description: 'Network fixture',
      figma: figma({
        pluginId: '__FIGMA_PLUGIN_ID__',
        pluginIdStatus: 'fixture-placeholder',
        distribution: 'public-community',
        devAllowedDomains: ['ws://localhost:8787'],
      }),
    })).toMatchObject({
      ok: false,
      report: {
        status: 'unavailable',
        distribution: 'public-community',
        losses: [
          { kind: 'ExternalIdentityUnverified' },
          { kind: 'DevelopmentNetworkExcluded' },
          { kind: 'NetworkReasoningMissing' },
        ],
      },
    });
  });

  it('emits caller-supplied development origins in the development profile', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Network fixture',
      figma: figma({ devAllowedDomains: ['ws://localhost:8787'] }),
    })).toMatchObject({
      ok: true,
      manifest: {
        networkAccess: {
          allowedDomains: ['none'],
          devAllowedDomains: ['ws://localhost:8787'],
        },
      },
      report: { status: 'mapped', distribution: 'development', losses: [] },
    });
  });

  it('withholds development origins from a public Community artifact and says so', () => {
    const projection = projectHostManifest('figma', manifest(), {
      description: 'Network fixture',
      figma: figma({ distribution: 'public-community', devAllowedDomains: ['ws://localhost:8787'] }),
    });
    expect(projection).toMatchObject({
      ok: true,
      manifest: { networkAccess: { allowedDomains: ['none'] } },
      report: {
        status: 'mapped',
        distribution: 'public-community',
        losses: [{ kind: 'DevelopmentNetworkExcluded', field: 'networkAccess.devAllowedDomains' }],
      },
    });
    expect(projection.ok && projection.manifest.networkAccess).not.toHaveProperty('devAllowedDomains');
  });

  it('takes documentAccess from the caller', () => {
    expect(projectHostManifest('figma', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma({ documentAccess: 'dynamic-page' }),
    })).toMatchObject({ ok: true, manifest: { documentAccess: 'dynamic-page' } });
  });

  it('asks for the private plugin API only when the caller says to', () => {
    // `false` and absent mean the same thing to Figma, and a key nobody needs in
    // a manifest under review is a question to answer. WHICH distributions ask
    // is the caller's decision, and this projects that answer without inventing
    // a rule of its own — which is the whole reason the sentence here does not
    // say what Figma would do about a public Community artifact that asks.
    // Figma documents the GRANT (development, and private to an organization)
    // and documents nothing about a Community submission that asks anyway; the
    // only sources for the rejection this comment used to assert are community
    // forum posts. See `@repo/canvas-sync`'s `figma-client/artifact.ts`, which
    // is where that belief is written down as one.
    const project = (enablePrivatePluginApi?: boolean) =>
      projectHostManifest('figma', manifest(), {
        description: 'Golden compatibility fixture',
        figma: figma(enablePrivatePluginApi === undefined ? {} : { enablePrivatePluginApi }),
      });

    expect(project(true)).toMatchObject({ ok: true, manifest: { enablePrivatePluginApi: true } });
    const off = project(false);
    expect(off.ok && off.manifest).not.toHaveProperty('enablePrivatePluginApi');
    const absent = project();
    expect(absent.ok && absent.manifest).not.toHaveProperty('enablePrivatePluginApi');
  });

  it('projects and de-duplicates Penpot permissions', () => {
    expect(projectHostManifest('penpot', manifest(), {
      description: 'Golden compatibility fixture',
    })).toEqual({
      ok: true,
      manifest: {
        name: 'Golden universal plugin',
        description: 'Golden compatibility fixture',
        version: 2,
        code: 'plugin.js',
        permissions: ['allow:localstorage', 'content:read', 'content:write', 'library:write'],
      },
      report: {
        host: 'penpot',
        status: 'mapped',
        permissionProjection: [
          { permission: 'clientStorage', status: 'mapped', values: ['allow:localstorage'] },
          { permission: 'document.read', status: 'mapped', values: ['content:read'] },
          { permission: 'document.write', status: 'mapped', values: ['content:write'] },
          { permission: 'variables.write', status: 'mapped', values: ['library:write'] },
        ],
        losses: [],
      },
    });
  });

  it('leaves the Penpot report free of a Figma distribution profile', () => {
    const projection = projectHostManifest('penpot', manifest(), {
      description: 'Golden compatibility fixture',
      figma: figma({ distribution: 'public-community' }),
    });
    expect(projection.report).not.toHaveProperty('distribution');
  });

  it('blocks a Penpot projection that cannot enforce exact network origins', () => {
    expect(projectHostManifest('penpot', manifest({
      permissions: ['network'],
      network: { allowedOrigins: ['https://api.example.com'] },
    }), { description: 'Network fixture' })).toEqual({
      ok: false,
      report: {
        host: 'penpot',
        status: 'unavailable',
        permissionProjection: [{ permission: 'network', status: 'unavailable' }],
        losses: [{
          kind: 'ExactNetworkPolicyUnavailable',
          field: 'network.allowedOrigins',
          detail: 'Penpot manifest v2 cannot enforce Crystal exact-origin grants.',
        }],
      },
    });
  });
});
