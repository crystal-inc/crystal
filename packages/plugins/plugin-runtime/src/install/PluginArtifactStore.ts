import type { PluginManifest } from '../package/types';

export const PLUGIN_CATALOG_VERSION = 1 as const;

export type PluginInstallProvenance =
  | { readonly kind: 'local-file'; readonly fileName: string }
  | { readonly kind: 'https-download'; readonly sourceUrl: string };

export interface PluginTrust {
  readonly status: 'Unverified';
}

export interface InstalledPluginArtifact {
  readonly catalogVersion: typeof PLUGIN_CATALOG_VERSION;
  readonly pluginId: string;
  readonly version: string;
  readonly digest: string;
  readonly manifest: PluginManifest;
  readonly packageBytes: Uint8Array;
  readonly provenance: PluginInstallProvenance;
  readonly trust: PluginTrust;
}

export type PluginArtifactStoreError =
  | { readonly kind: 'CatalogVersionMissing' }
  | { readonly kind: 'UnsupportedCatalogVersion'; readonly found: number }
  | { readonly kind: 'ConcurrentModification' }
  | { readonly kind: 'ArtifactCorrupt'; readonly pluginId: string; readonly digest: string }
  | { readonly kind: 'StorageFailure'; readonly operation: string };

export type PluginArtifactStoreResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: PluginArtifactStoreError };

export interface PluginArtifactStore {
  getActive(pluginId: string): Promise<PluginArtifactStoreResult<InstalledPluginArtifact | undefined>>;
  listActive(): Promise<PluginArtifactStoreResult<readonly InstalledPluginArtifact[]>>;
  activate(
    artifact: InstalledPluginArtifact,
    expectedActiveDigest: string | undefined,
  ): Promise<PluginArtifactStoreResult<void>>;
  remove(pluginId: string, expectedActiveDigest: string): Promise<PluginArtifactStoreResult<void>>;
}
