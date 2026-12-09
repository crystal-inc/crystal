import type { PermissionName, PluginManifest } from '@crystal/plugin-runtime';

export type BuildHost = 'figma' | 'penpot';

export interface HostManifestProjectionOptions {
  readonly description: string;
  readonly figmaPluginId?: string;
  readonly figmaPluginIdStatus?: 'registered' | 'fixture-placeholder';
}

export type PermissionProjection =
  | { readonly permission: PermissionName; readonly status: 'host-implicit' }
  | {
      readonly permission: PermissionName;
      readonly status: 'mapped';
      readonly values: readonly string[];
    }
  | { readonly permission: PermissionName; readonly status: 'unavailable' };

export interface ManifestProjectionLoss {
  readonly kind:
    | 'ExactNetworkPolicyUnavailable'
    | 'FigmaPluginIdentityMissing'
    | 'ExternalIdentityUnverified';
  readonly field: string;
  readonly detail: string;
}

export interface HostManifestProjectionReport {
  readonly host: BuildHost;
  readonly status: 'mapped' | 'unavailable' | 'unverified';
  readonly permissionProjection: readonly PermissionProjection[];
  readonly losses: readonly ManifestProjectionLoss[];
}

export type HostManifestProjection =
  | {
      readonly ok: true;
      readonly manifest: Readonly<Record<string, unknown>>;
      readonly report: HostManifestProjectionReport;
    }
  | { readonly ok: false; readonly report: HostManifestProjectionReport };

const PENPOT_PERMISSIONS = {
  'document.read': ['content:read'],
  'document.write': ['content:write'],
  'tokens.read': ['library:read'],
  'tokens.write': ['library:write'],
  'pluginData.private': ['content:write'],
  'pluginData.shared': ['content:write'],
  clientStorage: ['allow:localstorage'],
  ui: [],
  network: [],
  export: ['allow:downloads'],
  viewport: ['content:read'],
  fonts: ['content:read'],
  images: ['content:write'],
  notifications: [],
  events: ['content:read'],
} as const satisfies Readonly<Record<PermissionName, readonly string[]>>;

function sortedPermissions(manifest: PluginManifest): PermissionName[] {
  return [...manifest.permissions].sort((left, right) =>
    left.localeCompare(right),
  );
}

function figmaProjection(
  manifest: PluginManifest,
  options: HostManifestProjectionOptions,
): HostManifestProjection {
  if (!options.figmaPluginId || !options.figmaPluginIdStatus) {
    return {
      ok: false,
      report: {
        host: 'figma',
        status: 'unavailable',
        permissionProjection: sortedPermissions(manifest).map((permission) => ({
          permission,
          status: 'host-implicit',
        })),
        losses: [
          {
            kind: 'FigmaPluginIdentityMissing',
            field: 'id',
            detail:
              'Figma assigns plugin IDs; a registered ID is required to generate a runnable manifest.',
          },
        ],
      },
    };
  }

  const permissionProjection: PermissionProjection[] = sortedPermissions(
    manifest,
  ).map((permission) =>
    permission === 'network'
      ? {
          permission,
          status: 'mapped',
          values: [...(manifest.network?.allowedOrigins ?? [])],
        }
      : { permission, status: 'host-implicit' },
  );
  const projected: Record<string, unknown> = {
    name: manifest.name,
    id: options.figmaPluginId,
    api: '1.0.0',
    editorType: ['figma'],
    documentAccess: 'dynamic-page',
    main: 'code.js',
    networkAccess: {
      allowedDomains: manifest.network?.allowedOrigins.length
        ? [...manifest.network.allowedOrigins]
        : ['none'],
    },
  };
  if (manifest.ui) projected.ui = 'ui.html';
  const identityLoss: ManifestProjectionLoss[] =
    options.figmaPluginIdStatus === 'fixture-placeholder'
      ? [
          {
            kind: 'ExternalIdentityUnverified',
            field: 'id',
            detail:
              'The fixture placeholder is not a Figma-assigned plugin identity and is not runnable as-is.',
          },
        ]
      : [];
  return {
    ok: true,
    manifest: projected,
    report: {
      host: 'figma',
      status: identityLoss.length === 0 ? 'mapped' : 'unverified',
      permissionProjection,
      losses: identityLoss,
    },
  };
}

function penpotProjection(
  manifest: PluginManifest,
  options: HostManifestProjectionOptions,
): HostManifestProjection {
  const permissions = sortedPermissions(manifest);
  if (permissions.includes('network')) {
    return {
      ok: false,
      report: {
        host: 'penpot',
        status: 'unavailable',
        permissionProjection: permissions.map((permission) =>
          permission === 'network'
            ? { permission, status: 'unavailable' }
            : PENPOT_PERMISSIONS[permission].length === 0
              ? { permission, status: 'host-implicit' }
              : {
                  permission,
                  status: 'mapped',
                  values: [...PENPOT_PERMISSIONS[permission]],
                },
        ),
        losses: [
          {
            kind: 'ExactNetworkPolicyUnavailable',
            field: 'network.allowedOrigins',
            detail:
              'Penpot manifest v2 cannot enforce Crystal exact-origin grants.',
          },
        ],
      },
    };
  }

  const permissionProjection: PermissionProjection[] = permissions.map(
    (permission) => {
      const values = PENPOT_PERMISSIONS[permission];
      return values.length === 0
        ? { permission, status: 'host-implicit' }
        : { permission, status: 'mapped', values: [...values] };
    },
  );
  const hostPermissions = [
    ...new Set(
      permissionProjection.flatMap((entry) =>
        entry.status === 'mapped' ? entry.values : [],
      ),
    ),
  ].sort();
  return {
    ok: true,
    manifest: {
      name: manifest.name,
      description: options.description,
      version: 2,
      code: 'plugin.js',
      permissions: hostPermissions,
    },
    report: {
      host: 'penpot',
      status: 'mapped',
      permissionProjection,
      losses: [],
    },
  };
}

export function projectHostManifest(
  host: BuildHost,
  manifest: PluginManifest,
  options: HostManifestProjectionOptions,
): HostManifestProjection {
  return host === 'figma'
    ? figmaProjection(manifest, options)
    : penpotProjection(manifest, options);
}
