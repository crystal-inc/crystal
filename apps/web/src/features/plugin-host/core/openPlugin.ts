import type {
  InstalledPluginArtifact,
  PluginArtifactStoreError,
  PluginArtifactStoreResult,
  JsonValue,
  PermissionName,
  PluginVm,
  PluginVmExit,
  PluginVmSession,
} from '@glaze/plugin-runtime';
import { createPluginRpcBridge } from './bridge';

export interface InstalledPluginArtifactReader {
  getActive(pluginId: string): Promise<PluginArtifactStoreResult<InstalledPluginArtifact | undefined>>;
}

export type OpenPluginError =
  | { readonly kind: 'PluginNotInstalled'; readonly pluginId: string }
  | {
      readonly kind: 'ArtifactStoreError';
      readonly cause: PluginArtifactStoreError;
    }
  | {
      readonly kind: 'RuntimeUnavailable';
      readonly pluginId: string;
      readonly digest: string;
    };

export type OpenPluginResult =
  | {
      readonly ok: true;
      readonly closed: Promise<PluginVmExit>;
      readonly close: () => Promise<void>;
    }
  | { readonly ok: false; readonly error: OpenPluginError };

export interface WebPluginRuntimeHost {
  readonly vm: PluginVm;
  readonly resolveGrants: (artifact: InstalledPluginArtifact) => {
    readonly permissions: readonly PermissionName[];
    readonly networkOrigins?: readonly string[];
  };
  readonly createDispatch: (
    artifact: InstalledPluginArtifact,
    signal: AbortSignal,
  ) => (method: string, params: JsonValue) => Promise<JsonValue>;
}

/**
 * Open one persisted, re-verified plugin artifact. Phase 1 deliberately has no
 * evaluator: callers receive a typed RuntimeUnavailable after the durable store
 * proves which immutable snapshot would be launched. Phase 2 supplies the sole
 * PluginVm implementation behind this boundary.
 */
export async function openPlugin(
  pluginId: string,
  artifacts: InstalledPluginArtifactReader,
  host?: WebPluginRuntimeHost,
): Promise<OpenPluginResult> {
  const active = await artifacts.getActive(pluginId);
  if (!active.ok)
    return {
      ok: false,
      error: { kind: 'ArtifactStoreError', cause: active.error },
    };
  if (!active.value) return { ok: false, error: { kind: 'PluginNotInstalled', pluginId } };
  const artifact = active.value;
  if (!host) {
    return {
      ok: false,
      error: { kind: 'RuntimeUnavailable', pluginId, digest: artifact.digest },
    };
  }

  const sessionId = crypto.randomUUID();
  const abort = new AbortController();
  const grants = host.resolveGrants(artifact);
  if (
    grants.permissions.some((permission) => !artifact.manifest.permissions.includes(permission)) ||
    grants.networkOrigins?.some((origin) => !artifact.manifest.network?.allowedOrigins.includes(origin))
  ) {
    return {
      ok: false,
      error: { kind: 'RuntimeUnavailable', pluginId, digest: artifact.digest },
    };
  }
  const dispatch = host.createDispatch(artifact, abort.signal);
  let session: PluginVmSession | undefined;
  const bridge = createPluginRpcBridge({
    sessionId,
    artifact,
    grantedPermissions: grants.permissions,
    grantedNetworkOrigins: grants.networkOrigins,
    dispatch,
    send: async (bytes) => {
      if (!session) throw new Error('plugin VM transport is not ready');
      await session.post(bytes);
    },
  });
  try {
    session = await host.vm.start({
      artifact,
      sessionId,
      signal: abort.signal,
      receive: async (bytes) => {
        const result = await bridge.receive(bytes);
        if (!result.ok) throw new Error(`plugin RPC protocol failed: ${result.error.kind}`);
      },
    });
  } catch {
    abort.abort();
    return {
      ok: false,
      error: { kind: 'RuntimeUnavailable', pluginId, digest: artifact.digest },
    };
  }
  let closed = false;
  return {
    ok: true,
    closed: session.closed,
    close: async () => {
      if (closed) return;
      closed = true;
      abort.abort();
      await session?.stop('host-request');
    },
  };
}
