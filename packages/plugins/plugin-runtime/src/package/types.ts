import type { PermissionName } from '../permissions/types';

export type PluginDialect = 'universal' | 'figma' | 'penpot';

export interface PluginEntrypoint {
  readonly path: string;
}

export interface PluginNetworkPolicy {
  readonly allowedOrigins: readonly string[];
}

export interface PluginIntegrity {
  readonly algorithm: 'sha256';
  readonly files: Readonly<Record<string, string>>;
}

export interface PluginManifest {
  readonly manifestVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly dialect: PluginDialect;
  readonly main: PluginEntrypoint;
  readonly ui?: PluginEntrypoint;
  readonly permissions: readonly PermissionName[];
  readonly network?: PluginNetworkPolicy;
  readonly integrity?: PluginIntegrity;
}

export interface ValidatedPluginArtifact {
  readonly manifest: PluginManifest;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

export type PluginPackageLimitName =
  | 'archiveBytes'
  | 'entryCount'
  | 'entryCompressedBytes'
  | 'entryUncompressedBytes'
  | 'totalUncompressedBytes'
  | 'manifestBytes'
  | 'pathBytes'
  | 'pathDepth'
  | 'compressionRatio';

export type PluginPackageError =
  | { readonly kind: 'MalformedArchive'; readonly detail: string }
  | { readonly kind: 'UnsupportedArchive'; readonly feature: string }
  | {
      readonly kind: 'LimitExceeded';
      readonly limit: PluginPackageLimitName;
      readonly entry?: string;
    }
  | {
      readonly kind: 'InvalidPath';
      readonly reason: string;
      readonly entry?: string;
    }
  | {
      readonly kind: 'DuplicateEntry';
      readonly entry: string;
      readonly duplicateKind: 'raw' | 'normalized';
    }
  | {
      readonly kind: 'MetadataMismatch';
      readonly entry: string;
      readonly field: string;
    }
  | {
      readonly kind: 'InvalidEntryType';
      readonly entry: string;
      readonly entryType: string;
    }
  | { readonly kind: 'ChecksumMismatch'; readonly entry: string }
  | { readonly kind: 'InvalidManifest'; readonly issues: readonly string[] }
  | {
      readonly kind: 'MissingEntrypoint';
      readonly role: 'main' | 'ui';
      readonly path: string;
    };

export type PluginPackageResult =
  | { readonly ok: true; readonly artifact: ValidatedPluginArtifact }
  | { readonly ok: false; readonly error: PluginPackageError };

export interface PluginPackageLimits {
  readonly maxArchiveBytes: number;
  readonly maxEntries: number;
  readonly maxEntryCompressedBytes: number;
  readonly maxEntryUncompressedBytes: number;
  readonly maxTotalUncompressedBytes: number;
  readonly maxManifestBytes: number;
  readonly maxPathBytes: number;
  readonly maxPathDepth: number;
  readonly maxCompressionRatio: number;
}

export const DEFAULT_PLUGIN_PACKAGE_LIMITS: PluginPackageLimits = Object.freeze(
  {
    maxArchiveBytes: 32 * 1024 * 1024,
    maxEntries: 256,
    maxEntryCompressedBytes: 8 * 1024 * 1024,
    maxEntryUncompressedBytes: 16 * 1024 * 1024,
    maxTotalUncompressedBytes: 64 * 1024 * 1024,
    maxManifestBytes: 64 * 1024,
    maxPathBytes: 512,
    maxPathDepth: 16,
    maxCompressionRatio: 200,
  },
);
