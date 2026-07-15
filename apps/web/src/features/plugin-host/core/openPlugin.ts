import type {
  InstalledPluginArtifact,
  PluginArtifactStoreError,
  PluginArtifactStoreResult,
} from '@glaze/plugin-runtime';

export interface InstalledPluginArtifactReader {
  getActive(pluginId: string): Promise<PluginArtifactStoreResult<InstalledPluginArtifact | undefined>>;
}

export type OpenPluginError =
  | { readonly kind: 'PluginNotInstalled'; readonly pluginId: string }
  | { readonly kind: 'ArtifactStoreError'; readonly cause: PluginArtifactStoreError }
  | { readonly kind: 'RuntimeUnavailable'; readonly pluginId: string; readonly digest: string };

export type OpenPluginResult =
  | { readonly ok: true; readonly close: () => Promise<void> }
  | { readonly ok: false; readonly error: OpenPluginError };

/**
 * Open one persisted, re-verified plugin artifact. Phase 1 deliberately has no
 * evaluator: callers receive a typed RuntimeUnavailable after the durable store
 * proves which immutable snapshot would be launched. Phase 2 supplies the sole
 * PluginVm implementation behind this boundary.
 */
export async function openPlugin(pluginId: string, artifacts: InstalledPluginArtifactReader): Promise<OpenPluginResult> {
  const active = await artifacts.getActive(pluginId);
  if (!active.ok) return { ok: false, error: { kind: 'ArtifactStoreError', cause: active.error } };
  if (!active.value) return { ok: false, error: { kind: 'PluginNotInstalled', pluginId } };
  return {
    ok: false,
    error: { kind: 'RuntimeUnavailable', pluginId, digest: active.value.digest },
  };
}
