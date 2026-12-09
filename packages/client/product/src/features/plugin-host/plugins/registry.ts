import {
  DEFAULT_PLUGIN_PACKAGE_LIMITS,
  installPlugin,
  type InstallPluginError,
  type PluginArtifactStore,
  type PluginArtifactStoreError,
  type PluginDialect,
  type PluginInstallConfirmation,
  type PluginInstallProvenance,
  type PluginInstallation,
  type PermissionName,
  type PluginTrust,
} from '@crystal/plugin-runtime';
import { IndexedDbPluginArtifactStore } from '../storage/IndexedDbPluginArtifactStore';

export interface InstalledPluginEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly digest: string;
  readonly dialect: PluginDialect;
  readonly declaredPermissions: readonly PermissionName[];
  readonly grantedPermissions: readonly PermissionName[];
  readonly grantedNetworkOrigins: readonly string[];
  readonly provenance: PluginInstallProvenance;
  readonly trust: PluginTrust;
}

export type PluginRegistryError =
  | { readonly kind: 'StoreError'; readonly cause: PluginArtifactStoreError }
  | { readonly kind: 'InstallError'; readonly cause: InstallPluginError }
  | { readonly kind: 'InstalledPluginMissing' }
  | { readonly kind: 'InvalidHttpsUrl' }
  | { readonly kind: 'DownloadFailed' }
  | { readonly kind: 'DownloadHttpError'; readonly status: number }
  | { readonly kind: 'DownloadBodyMissing' }
  | { readonly kind: 'DownloadTooLarge'; readonly maxBytes: number };

export type PluginRegistryResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: PluginRegistryError };

type Download = (
  url: string,
  init: { readonly redirect: 'error' },
) => Promise<Response>;

function toEntry({
  artifact,
  grants,
}: PluginInstallation): InstalledPluginEntry {
  return Object.freeze({
    id: artifact.pluginId,
    name: artifact.manifest.name,
    version: artifact.version,
    digest: artifact.digest,
    dialect: artifact.manifest.dialect,
    declaredPermissions: Object.freeze([...artifact.manifest.permissions]),
    grantedPermissions: Object.freeze([...grants.permissions]),
    grantedNetworkOrigins: Object.freeze([...grants.networkOrigins]),
    provenance: artifact.provenance,
    trust: artifact.trust,
  });
}

function validHttpsUrl(sourceUrl: string): string | undefined {
  try {
    const url = new URL(sourceUrl);
    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      url.hash !== ''
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

async function readBoundedBody(
  response: Response,
): Promise<PluginRegistryResult<Uint8Array>> {
  const maxBytes = DEFAULT_PLUGIN_PACKAGE_LIMITS.maxArchiveBytes;
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) {
      return { ok: false, error: { kind: 'DownloadTooLarge', maxBytes } };
    }
  }
  if (!response.body)
    return { ok: false, error: { kind: 'DownloadBodyMissing' } };

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      totalBytes += result.value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { ok: false, error: { kind: 'DownloadTooLarge', maxBytes } };
      }
      chunks.push(result.value.slice());
    }
  } catch {
    return { ok: false, error: { kind: 'DownloadFailed' } };
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, value: bytes };
}

export class PluginRegistry {
  private readonly artifactStore: PluginArtifactStore;
  private readonly download: Download;

  constructor(
    artifactStore: PluginArtifactStore = new IndexedDbPluginArtifactStore(),
    download: Download = (url, init) => fetch(url, init),
  ) {
    this.artifactStore = artifactStore;
    this.download = download;
  }

  async list(): Promise<PluginRegistryResult<readonly InstalledPluginEntry[]>> {
    const result = await this.artifactStore.listActive();
    if (!result.ok)
      return { ok: false, error: { kind: 'StoreError', cause: result.error } };
    return {
      ok: true,
      value: Object.freeze(
        result.value
          .map(toEntry)
          .sort((left, right) => left.id.localeCompare(right.id)),
      ),
    };
  }

  getActive(pluginId: string) {
    return this.artifactStore.getActive(pluginId);
  }

  async updateGrants(
    entry: Pick<InstalledPluginEntry, 'id' | 'digest'>,
    grants: {
      readonly permissions: readonly PermissionName[];
      readonly networkOrigins: readonly string[];
    },
  ): Promise<PluginRegistryResult<void>> {
    const result = await this.artifactStore.updateGrants(
      {
        pluginId: entry.id,
        artifactDigest: entry.digest,
        permissions: grants.permissions,
        networkOrigins: grants.networkOrigins,
      },
      entry.digest,
    );
    return result.ok
      ? { ok: true, value: undefined }
      : { ok: false, error: { kind: 'StoreError', cause: result.error } };
  }

  async installLocal(
    fileName: string,
    bytes: Uint8Array,
    confirm: (request: PluginInstallConfirmation) => Promise<boolean>,
  ): Promise<PluginRegistryResult<InstalledPluginEntry>> {
    return this.install({ kind: 'local-file', fileName, bytes }, confirm);
  }

  async installHttps(
    sourceUrl: string,
    confirm: (request: PluginInstallConfirmation) => Promise<boolean>,
  ): Promise<PluginRegistryResult<InstalledPluginEntry>> {
    const url = validHttpsUrl(sourceUrl);
    if (!url) return { ok: false, error: { kind: 'InvalidHttpsUrl' } };

    let response: Response;
    try {
      response = await this.download(url, { redirect: 'error' });
    } catch {
      return { ok: false, error: { kind: 'DownloadFailed' } };
    }
    if (!response.ok)
      return {
        ok: false,
        error: { kind: 'DownloadHttpError', status: response.status },
      };
    const body = await readBoundedBody(response);
    if (!body.ok) return body;
    return this.install(
      { kind: 'https-download', sourceUrl: url, bytes: body.value },
      confirm,
    );
  }

  async remove(
    entry: Pick<InstalledPluginEntry, 'id' | 'digest'>,
  ): Promise<PluginRegistryResult<void>> {
    const result = await this.artifactStore.remove(entry.id, entry.digest);
    return result.ok
      ? { ok: true, value: undefined }
      : { ok: false, error: { kind: 'StoreError', cause: result.error } };
  }

  private async install(
    source:
      | {
          readonly kind: 'local-file';
          readonly fileName: string;
          readonly bytes: Uint8Array;
        }
      | {
          readonly kind: 'https-download';
          readonly sourceUrl: string;
          readonly bytes: Uint8Array;
        },
    confirm: (request: PluginInstallConfirmation) => Promise<boolean>,
  ): Promise<PluginRegistryResult<InstalledPluginEntry>> {
    const result = await installPlugin({
      source,
      store: this.artifactStore,
      confirm,
    });
    if (!result.ok)
      return {
        ok: false,
        error: { kind: 'InstallError', cause: result.error },
      };
    const active = await this.artifactStore.getActive(result.artifact.pluginId);
    if (!active.ok)
      return { ok: false, error: { kind: 'StoreError', cause: active.error } };
    if (!active.value)
      return { ok: false, error: { kind: 'InstalledPluginMissing' } };
    return { ok: true, value: toEntry(active.value) };
  }
}
