import { parsePluginPackage } from '../package/archive';
import { sha256Hex } from '../package/digest';
import type { PluginPackageError, ValidatedPluginArtifact } from '../package/types';
import {
  PLUGIN_CATALOG_VERSION,
  type InstalledPluginArtifact,
  type PluginArtifactStore,
  type PluginArtifactStoreError,
  type PluginInstallProvenance,
} from './PluginArtifactStore';
import { trustForInstallSource } from './trust';

export type PluginInstallSource =
  | { readonly kind: 'local-file'; readonly fileName: string; readonly bytes: Uint8Array }
  | { readonly kind: 'https-download'; readonly sourceUrl: string; readonly bytes: Uint8Array };

export interface PluginInstallConfirmation {
  readonly pluginId: string;
  readonly version: string;
  readonly digest: string;
  readonly provenance: PluginInstallProvenance;
  readonly addedPermissions: readonly string[];
  readonly removedPermissions: readonly string[];
  readonly trust: { readonly status: 'Unverified' };
}

export interface InstallPluginInput {
  readonly source: PluginInstallSource;
  readonly expectedDigest?: string;
  readonly store: PluginArtifactStore;
  readonly confirm: (request: PluginInstallConfirmation) => Promise<boolean>;
}

export type InstallPluginError =
  | { readonly kind: 'InvalidInstallSource' }
  | { readonly kind: 'InvalidPackage'; readonly cause: PluginPackageError }
  | { readonly kind: 'DigestMismatch'; readonly expected: string; readonly actual: string }
  | { readonly kind: 'IntegrityMismatch'; readonly path: string; readonly expected?: string; readonly actual?: string }
  | { readonly kind: 'SameVersionDifferentContent'; readonly pluginId: string; readonly version: string }
  | { readonly kind: 'UserDeclined' }
  | { readonly kind: 'StoreError'; readonly cause: PluginArtifactStoreError };

export type InstallPluginResult =
  | {
      readonly ok: true;
      readonly status: 'installed' | 'already-installed';
      readonly artifact: InstalledPluginArtifact;
      readonly addedPermissions: readonly string[];
      readonly removedPermissions: readonly string[];
    }
  | { readonly ok: false; readonly error: InstallPluginError };

function provenanceFor(source: PluginInstallSource): PluginInstallProvenance | undefined {
  if (source.kind === 'local-file') {
    return source.fileName.trim().length > 0
      ? Object.freeze({ kind: 'local-file', fileName: source.fileName })
      : undefined;
  }
  try {
    const url = new URL(source.sourceUrl);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.hash !== '') return undefined;
    return Object.freeze({ kind: 'https-download', sourceUrl: url.href });
  } catch {
    return undefined;
  }
}

async function verifyIntegrity(
  artifact: ValidatedPluginArtifact,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: InstallPluginError }> {
  const integrity = artifact.manifest.integrity;
  if (!integrity) return { ok: true };
  const actualPaths = [...artifact.files.keys()].filter((path) => path !== '/manifest.json').sort();
  const declaredPaths = Object.keys(integrity.files).sort();
  const missing = actualPaths.find((path) => !Object.hasOwn(integrity.files, path));
  if (missing) return { ok: false, error: { kind: 'IntegrityMismatch', path: missing } };
  const extra = declaredPaths.find((path) => !artifact.files.has(path));
  if (extra) return { ok: false, error: { kind: 'IntegrityMismatch', path: extra } };
  for (const path of actualPaths) {
    const bytes = artifact.files.get(path)!;
    const actual = await sha256Hex(bytes);
    const expected = integrity.files[path]!;
    if (actual !== expected) return { ok: false, error: { kind: 'IntegrityMismatch', path, expected, actual } };
  }
  return { ok: true };
}

function permissionDelta(current: readonly string[], next: readonly string[]): {
  addedPermissions: readonly string[];
  removedPermissions: readonly string[];
} {
  const currentSet = new Set(current);
  const nextSet = new Set(next);
  return {
    addedPermissions: Object.freeze([...nextSet].filter((permission) => !currentSet.has(permission)).sort()),
    removedPermissions: Object.freeze([...currentSet].filter((permission) => !nextSet.has(permission)).sort()),
  };
}

export async function installPlugin(input: InstallPluginInput): Promise<InstallPluginResult> {
  const provenance = provenanceFor(input.source);
  if (!provenance) return { ok: false, error: { kind: 'InvalidInstallSource' } };
  const packageBytes = input.source.bytes.slice();
  const parsed = await parsePluginPackage(packageBytes);
  if (!parsed.ok) return { ok: false, error: { kind: 'InvalidPackage', cause: parsed.error } };
  const digest = await sha256Hex(packageBytes);
  if (input.expectedDigest !== undefined && input.expectedDigest !== digest) {
    return { ok: false, error: { kind: 'DigestMismatch', expected: input.expectedDigest, actual: digest } };
  }
  const integrity = await verifyIntegrity(parsed.artifact);
  if (!integrity.ok) return integrity;

  const activeResult = await input.store.getActive(parsed.artifact.manifest.id);
  if (!activeResult.ok) return { ok: false, error: { kind: 'StoreError', cause: activeResult.error } };
  const current = activeResult.value;
  const delta = permissionDelta(current?.manifest.permissions ?? [], parsed.artifact.manifest.permissions);
  const trust = trustForInstallSource(provenance);
  const installed: InstalledPluginArtifact = Object.freeze({
    catalogVersion: PLUGIN_CATALOG_VERSION,
    pluginId: parsed.artifact.manifest.id,
    version: parsed.artifact.manifest.version,
    digest,
    manifest: parsed.artifact.manifest,
    packageBytes,
    provenance,
    trust,
  });

  if (current?.digest === digest) {
    return { ok: true, status: 'already-installed', artifact: installed, ...delta };
  }
  if (current?.version === installed.version) {
    return {
      ok: false,
      error: { kind: 'SameVersionDifferentContent', pluginId: installed.pluginId, version: installed.version },
    };
  }

  const confirmation = Object.freeze({
    pluginId: installed.pluginId,
    version: installed.version,
    digest,
    provenance,
    ...delta,
    trust,
  });
  if (!(await input.confirm(confirmation))) return { ok: false, error: { kind: 'UserDeclined' } };
  const activated = await input.store.activate(installed, current?.digest);
  if (!activated.ok) return { ok: false, error: { kind: 'StoreError', cause: activated.error } };
  return { ok: true, status: 'installed', artifact: installed, ...delta };
}
