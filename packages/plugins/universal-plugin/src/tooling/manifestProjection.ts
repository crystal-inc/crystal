import type { PermissionName, PluginManifest } from '@glaze/plugin-runtime';
import { requiresNetworkReasoning } from './figmaNetworkAccess';

export type BuildHost = 'figma' | 'penpot';

/**
 * How a built Figma artifact reaches the people who run it. A development
 * artifact is loaded locally from its manifest; a public Community artifact is
 * the one submitted for release. Private-organization distribution is not built.
 */
export type FigmaDistributionProfile = 'development' | 'public-community';

/**
 * Figma documents `dynamic-page` as the only accepted `documentAccess` value and
 * requires the field on every new plugin. The union exists so the caller states
 * the choice instead of the projection assuming it, and it grows if Figma ever
 * accepts a second value.
 */
export type FigmaDocumentAccess = 'dynamic-page';

/** The `networkAccess` block of a projected Figma manifest. */
interface FigmaNetworkAccess {
  readonly allowedDomains: readonly string[];
  readonly reasoning?: string;
  readonly devAllowedDomains?: readonly string[];
}

export type FigmaPluginIdStatus = 'registered' | 'fixture-placeholder';

/** Everything only Figma needs, and only the caller can know. */
export interface FigmaProjectionOptions {
  /** A Figma-assigned plugin id, or a build-only placeholder standing in for one. */
  readonly pluginId: string;
  readonly pluginIdStatus: FigmaPluginIdStatus;
  readonly distribution: FigmaDistributionProfile;
  /** Defaults to `dynamic-page`. */
  readonly documentAccess?: FigmaDocumentAccess;
  /** Match patterns reachable only while the plugin runs in development. */
  readonly devAllowedDomains?: readonly string[];
  /** Why the plugin needs its allowed domains. Figma requires this for local and development servers. */
  readonly networkReasoning?: string;
}

export interface HostManifestProjectionOptions {
  readonly description: string;
  readonly figma?: FigmaProjectionOptions;
}

export type PermissionProjection =
  | { readonly permission: PermissionName; readonly status: 'host-implicit' }
  | { readonly permission: PermissionName; readonly status: 'mapped'; readonly values: readonly string[] }
  | { readonly permission: PermissionName; readonly status: 'unavailable' };

export interface ManifestProjectionLoss {
  readonly kind:
    | 'ExactNetworkPolicyUnavailable'
    | 'FigmaPluginIdentityMissing'
    | 'ExternalIdentityUnverified'
    | 'NetworkReasoningMissing'
    | 'NetworkReasoningUnused'
    | 'DevelopmentNetworkExcluded';
  readonly field: string;
  readonly detail: string;
}

export interface HostManifestProjectionReport {
  readonly host: BuildHost;
  readonly status: 'mapped' | 'unavailable' | 'unverified';
  /** Present only for Figma, the one host whose artifact differs by distribution. */
  readonly distribution?: FigmaDistributionProfile;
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
  'variables.read': ['library:read'],
  'variables.write': ['library:write'],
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
  return [...manifest.permissions].sort((left, right) => left.localeCompare(right));
}

function figmaProjection(
  manifest: PluginManifest,
  options: HostManifestProjectionOptions,
): HostManifestProjection {
  const figma = options.figma;
  const permissionProjection: PermissionProjection[] = sortedPermissions(manifest).map((permission) =>
    permission === 'network'
      ? { permission, status: 'mapped', values: [...(manifest.network?.allowedOrigins ?? [])] }
      : { permission, status: 'host-implicit' },
  );

  if (!figma) {
    return {
      ok: false,
      report: {
        host: 'figma',
        status: 'unavailable',
        permissionProjection,
        losses: [{
          kind: 'FigmaPluginIdentityMissing',
          field: 'id',
          detail: 'Figma assigns plugin IDs; a registered ID is required to generate a runnable manifest.',
        }],
      },
    };
  }

  const identityUnverified = figma.pluginIdStatus === 'fixture-placeholder';
  // `["none"]` is Figma's documented "block all external network resources" list.
  const grantedOrigins = manifest.network?.allowedOrigins ?? [];
  const allowedDomains = grantedOrigins.length > 0 ? [...grantedOrigins] : ['none'];
  // Development origins open a local channel while the plugin is loaded from its
  // own manifest. A public Community artifact is built without them rather than
  // carrying a development server into a release.
  const requestedDevDomains = figma.devAllowedDomains ?? [];
  const shipsDevDomains = figma.distribution === 'development';
  // A reasoning explains the granted domains, so with none granted there is nothing to explain.
  const emitsReasoning = figma.networkReasoning !== undefined && grantedOrigins.length > 0;

  // Every loss is collected before the refusal below, so refusing for one reason
  // never hides the others.
  const losses: ManifestProjectionLoss[] = [];
  if (identityUnverified) {
    losses.push({
      kind: 'ExternalIdentityUnverified',
      field: 'id',
      detail: 'The fixture placeholder is not a Figma-assigned plugin identity and is not runnable as-is.',
    });
  }
  if (!shipsDevDomains && requestedDevDomains.length > 0) {
    losses.push({
      kind: 'DevelopmentNetworkExcluded',
      field: 'networkAccess.devAllowedDomains',
      detail: 'A public Community artifact is built without the caller\'s development-only origins.',
    });
  }
  if (figma.networkReasoning !== undefined && !emitsReasoning) {
    losses.push({
      kind: 'NetworkReasoningUnused',
      field: 'networkAccess.reasoning',
      detail: 'A reasoning justifies granted domains, and this manifest grants none, so it is left out.',
    });
  }

  if (requiresNetworkReasoning(allowedDomains) && figma.networkReasoning === undefined) {
    return {
      ok: false,
      report: {
        host: 'figma',
        status: 'unavailable',
        distribution: figma.distribution,
        permissionProjection,
        losses: [...losses, {
          kind: 'NetworkReasoningMissing',
          field: 'networkAccess.reasoning',
          detail:
            'Figma requires networkAccess.reasoning when allowedDomains name "*" or a local or development server, '
            + 'and the projection will not invent one.',
        }],
      },
    };
  }

  const networkAccess: FigmaNetworkAccess = {
    allowedDomains,
    ...(emitsReasoning ? { reasoning: figma.networkReasoning } : {}),
    ...(shipsDevDomains && requestedDevDomains.length > 0
      ? { devAllowedDomains: [...requestedDevDomains] }
      : {}),
  };

  const projected: Record<string, unknown> = {
    name: manifest.name,
    id: figma.pluginId,
    api: '1.0.0',
    editorType: ['figma'],
    documentAccess: figma.documentAccess ?? 'dynamic-page',
    main: 'code.js',
    networkAccess,
  };
  if (manifest.ui) projected.ui = 'ui.html';

  return {
    ok: true,
    manifest: projected,
    report: {
      host: 'figma',
      status: identityUnverified ? 'unverified' : 'mapped',
      distribution: figma.distribution,
      permissionProjection,
      losses,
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
              : { permission, status: 'mapped', values: [...PENPOT_PERMISSIONS[permission]] },
        ),
        losses: [{
          kind: 'ExactNetworkPolicyUnavailable',
          field: 'network.allowedOrigins',
          detail: 'Penpot manifest v2 cannot enforce Glaze exact-origin grants.',
        }],
      },
    };
  }

  const permissionProjection: PermissionProjection[] = permissions.map((permission) => {
    const values = PENPOT_PERMISSIONS[permission];
    return values.length === 0
      ? { permission, status: 'host-implicit' }
      : { permission, status: 'mapped', values: [...values] };
  });
  const hostPermissions = [...new Set(permissionProjection.flatMap((entry) =>
    entry.status === 'mapped' ? entry.values : []))].sort();
  return {
    ok: true,
    manifest: {
      name: manifest.name,
      description: options.description,
      version: 2,
      code: 'plugin.js',
      permissions: hostPermissions,
    },
    report: { host: 'penpot', status: 'mapped', permissionProjection, losses: [] },
  };
}

export function projectHostManifest(
  host: BuildHost,
  manifest: PluginManifest,
  options: HostManifestProjectionOptions,
): HostManifestProjection {
  return host === 'figma' ? figmaProjection(manifest, options) : penpotProjection(manifest, options);
}
