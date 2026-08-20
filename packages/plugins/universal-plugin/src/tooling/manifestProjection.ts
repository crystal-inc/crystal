import { isPermissionName, type PermissionName, type PluginManifest } from '@crystal/plugin-runtime';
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
  /**
   * Match patterns the plugin may reach in every artifact, unioned with the
   * canonical policy's origins. This is where a pattern the Crystal origin policy
   * cannot express — a `ws://` scheme, a loopback literal — enters the Figma
   * manifest, so it does not have to be smuggled into a canonical grant.
   */
  readonly allowedDomains?: readonly string[];
  /** Match patterns reachable only while the plugin runs in development. */
  readonly devAllowedDomains?: readonly string[];
  /** Why the plugin needs its allowed domains. Figma requires this for local and development servers. */
  readonly networkReasoning?: string;
  /**
   * Ask Figma for the private plugin API — `figma.fileKey` and its siblings.
   *
   * Figma grants these only to plugins private to an organization and to plugins
   * running in development, and only when the manifest asks. Emitted VERBATIM
   * when set and left out entirely when not, because a manifest that asks for a
   * capability the distribution cannot have is a manifest Figma rejects — so
   * WHICH distributions may ask is the caller's decision, stated where the
   * caller states everything else about its artifact, rather than a rule this
   * projection invents.
   */
  readonly enablePrivatePluginApi?: boolean;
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
    | 'FigmaTargetUnconfigured'
    | 'ExternalIdentityUnverified'
    | 'NetworkReasoningMissing'
    | 'NetworkReasoningUnused'
    | 'DevelopmentNetworkExcluded'
    | 'UnknownPermissionDeclared';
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

/**
 * Every permission this SDK models → the Penpot manifest grants it becomes.
 *
 * Indexed by `PermissionName` and total over it, and that totality is REAL
 * rather than declared: `projectHostManifest` refuses a manifest naming a
 * permission outside `PERMISSION_NAMES` before either host projection runs, so
 * by the time a key reaches this table it has been checked against the same
 * closed set the runtime's own manifest parser checks. Move that gate and this
 * becomes a plain object indexed by an author's untrusted string again — see
 * `unknownPermissions` for what that did.
 */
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
          kind: 'FigmaTargetUnconfigured',
          field: 'figma',
          detail:
            'Projecting a Figma manifest needs the Figma-assigned plugin id, its status, and a distribution '
            + 'profile. None was supplied, so there is nothing to project.',
        }],
      },
    };
  }

  const identityUnverified = figma.pluginIdStatus === 'fixture-placeholder';

  // Two gates, two runtimes. `manifest.network.allowedOrigins` is the canonical
  // policy the Crystal sandbox enforces at runtime, and it is deliberately narrow:
  // canonical HTTPS origins, no `ws`, no IP literals. Figma's `allowedDomains`
  // governs a different runtime with a different grammar, and it has to express
  // patterns the Crystal gate does not — a local bridge on `ws://127.0.0.1` among
  // them. So the caller supplies those separately and the two are unioned here.
  // Do NOT collapse this by widening the Crystal origin policy: that gate decides
  // what plugins running inside Crystal may reach, and loosening it to satisfy
  // Figma's manifest would weaken the sandbox boundary for every plugin.
  const grantedOrigins = manifest.network?.allowedOrigins ?? [];
  const grantedDomains = [...new Set([...grantedOrigins, ...(figma.allowedDomains ?? [])])];
  // `["none"]` is Figma's documented "block all external network resources" list.
  const allowedDomains = grantedDomains.length > 0 ? grantedDomains : ['none'];
  // Development origins open a local channel while the plugin is loaded from its
  // own manifest. A public Community artifact is built without them rather than
  // carrying a development-only server into a release.
  const requestedDevDomains = figma.devAllowedDomains ?? [];
  const shipsDevDomains = figma.distribution === 'development';
  // A reasoning explains the granted domains, so with none granted there is nothing to explain.
  const emitsReasoning = figma.networkReasoning !== undefined && grantedDomains.length > 0;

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
      detail:
        'A public Community artifact keeps its allowedDomains and is built without the caller\'s '
        + 'development-only origins.',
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

  const projected = {
    name: manifest.name,
    id: figma.pluginId,
    api: '1.0.0',
    editorType: ['figma'],
    documentAccess: figma.documentAccess ?? 'dynamic-page',
    main: 'code.js',
    networkAccess,
    ...(manifest.ui ? { ui: 'ui.html' } : {}),
    // Absent unless asked for: `false` and absent mean the same thing to Figma,
    // and a key nobody needs in a manifest under review is a question to answer.
    ...(figma.enablePrivatePluginApi === true ? { enablePrivatePluginApi: true } : {}),
  };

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
          detail: 'Penpot manifest v2 cannot enforce Crystal exact-origin grants.',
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

/**
 * The permissions this manifest declares that this runtime has never heard of.
 *
 * `PluginManifest.permissions` is typed `readonly PermissionName[]`, which is a
 * claim about the data rather than a fact about it: this function is exported
 * tooling, and the manifest reaching it comes from a plugin author's build
 * script — a `JSON.parse` of their `manifest.json`, or a literal they typed —
 * not from `parsePluginManifest`, which is the only thing that ever checks the
 * claim. So the array is read here as the strings it actually holds.
 *
 * Nothing downstream survived an unchecked one. `PENPOT_PERMISSIONS[permission]`
 * on an ordinary unknown word is `undefined.length`, a `TypeError` out of a
 * build tool, with a message about our internals rather than about the author's
 * manifest. On a word naming a member of `Object.prototype` it is quieter and
 * worse: `"toString"` resolves to a `Function` whose `.length` is 0, so the
 * permission is reported as `host-implicit` — a build claiming Penpot grants,
 * implicitly, a permission that does not exist. Figma never indexes the table at
 * all and so reported every unknown word as `host-implicit` without even a
 * crash to notice.
 */
function unknownPermissions(manifest: PluginManifest): readonly string[] {
  const declared: readonly string[] = manifest.permissions;
  return [...new Set(declared.filter((permission) => !isPermissionName(permission)))].sort();
}

export function projectHostManifest(
  host: BuildHost,
  manifest: PluginManifest,
  options: HostManifestProjectionOptions,
): HostManifestProjection {
  const unknown = unknownPermissions(manifest);
  if (unknown.length > 0) {
    // The whole projection is refused rather than the offending permissions
    // being dropped, and that is the same answer the runtime gives the same
    // input: `parsePluginManifest` refuses the entire manifest as
    // `InvalidManifest` when `permissions` names a word outside
    // `PERMISSION_NAMES`. A build tool that projected the rest would hand back
    // an artifact whose host manifest is missing a grant the author asked for,
    // which is the silent loss this package exists to refuse.
    //
    // `permissionProjection` is empty for the same reason it is not partial: a
    // manifest carrying a permission this runtime cannot name has not been read
    // successfully, and listing the words we did recognise would imply the rest
    // were considered and found unavailable.
    return {
      ok: false,
      report: {
        host,
        status: 'unavailable',
        ...(host === 'figma' && options.figma ? { distribution: options.figma.distribution } : {}),
        permissionProjection: [],
        losses: [{
          kind: 'UnknownPermissionDeclared',
          field: 'permissions',
          detail:
            'The manifest declares permissions this runtime does not define, so what the plugin is asking '
            + `for cannot be known: ${unknown.map((permission) => JSON.stringify(permission)).join(', ')}.`,
        }],
      },
    };
  }
  return host === 'figma' ? figmaProjection(manifest, options) : penpotProjection(manifest, options);
}
